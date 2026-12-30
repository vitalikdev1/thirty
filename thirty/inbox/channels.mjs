import { attachments, upload } from './media.mjs';
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';

export function matches(value, secret) {
  if (!secret || typeof value !== 'string') return false;
  const bytes = Buffer.from(value);
  const expected = Buffer.from(secret);
  return bytes.length === expected.length && timingSafeEqual(bytes, expected);
}

export function receive(channel, headers, raw, settings) {
  const event = JSON.parse(raw);
  const messages = [];
  function add(peer, id, name, text, message) {
    const files = attachments(channel, message);
    text ??= '';
    if (
      !peer ||
      !id ||
      typeof text !== 'string' ||
      (!text.trim() && !files.length)
    )
      return;
    messages.push([
      channel,
      String(peer),
      String(id),
      name || String(peer),
      text,
      files,
    ]);
  }

  switch (channel) {
    case 'telegram': {
      if (
        !settings.TELEGRAM_TOKEN ||
        !matches(
          headers['x-telegram-bot-api-secret-token'],
          settings.TELEGRAM_SECRET,
        )
      )
        return;
      const message = event.message;
      if (message?.chat?.type === 'private' && !message.from?.is_bot)
        add(
          message.chat.id,
          message.message_id,
          message.chat.first_name,
          message.text ?? message.caption,
          message,
        );
      break;
    }
    case 'max': {
      if (
        !settings.MAX_TOKEN ||
        !matches(headers['x-max-bot-api-secret'], settings.MAX_SECRET)
      )
        return;
      const message = event.message;
      if (
        event.update_type === 'message_created' &&
        message?.recipient?.chat_type === 'dialog' &&
        !message.sender?.is_bot
      )
        add(
          message.sender?.user_id,
          message.body?.mid,
          message.sender?.name,
          message.body?.text,
          message,
        );
      break;
    }
    case 'vk': {
      if (
        !settings.VK_TOKEN ||
        !settings.VK_CONFIRMATION ||
        !settings.VK_GROUP_ID ||
        String(event.group_id) !== settings.VK_GROUP_ID ||
        !matches(event.secret, settings.VK_SECRET)
      )
        return;
      if (event.type === 'confirmation')
        return { messages, response: settings.VK_CONFIRMATION };
      const message = event.object?.message;
      if (
        event.type === 'message_new' &&
        !message?.out &&
        message?.peer_id > 0 &&
        message.peer_id === message.from_id
      )
        add(
          message.peer_id,
          message.conversation_message_id || message.id,
          null,
          message.text,
          message,
        );
      break;
    }
    case 'whatsapp': {
      if (
        !settings.WA_APP_SECRET ||
        !settings.WA_TOKEN ||
        !settings.WA_PHONE_ID
      )
        return;
      const signature = createHmac('sha256', settings.WA_APP_SECRET)
        .update(raw)
        .digest('hex');
      if (!matches(headers['x-hub-signature-256'], 'sha256=' + signature))
        return;
      for (const entry of event.entry ?? []) {
        for (const { value } of entry.changes ?? []) {
          if (value?.metadata?.phone_number_id !== settings.WA_PHONE_ID)
            continue;
          for (const message of value.messages ?? []) {
            const contact = value.contacts?.find(
              (item) => item.wa_id === message.from,
            );
            add(
              message.from,
              message.id,
              contact?.profile?.name,
              message.text?.body ??
                message.image?.caption ??
                message.document?.caption,
              message,
            );
          }
        }
      }
      break;
    }
    default:
      return;
  }
  return { messages, response: 'ok' };
}

export async function send({ channel, peer }, text, settings, request, file) {
  let url, body, authorization;
  switch (channel) {
    case 'telegram':
      if (!settings.TELEGRAM_TOKEN) return false;
      url =
        'https://api.telegram.org/bot' +
        settings.TELEGRAM_TOKEN +
        '/sendMessage';
      body = { chat_id: peer, text };
      break;
    case 'max':
      if (!settings.MAX_TOKEN) return false;
      url =
        'https://platform-api2.max.ru/messages?user_id=' +
        encodeURIComponent(peer);
      authorization = settings.MAX_TOKEN;
      body = { text };
      break;
    case 'vk':
      if (!settings.VK_TOKEN) return false;
      url = 'https://api.vk.com/method/messages.send';
      body = new URLSearchParams({
        peer_id: peer,
        message: text,
        access_token: settings.VK_TOKEN,
        random_id: String(randomInt(1, 2147483647)),
        v: '5.199',
      });
      break;
    case 'whatsapp':
      if (!settings.WA_TOKEN || !settings.WA_PHONE_ID) return false;
      url =
        'https://graph.facebook.com/' +
        (settings.WA_VERSION || 'v23.0') +
        '/' +
        settings.WA_PHONE_ID +
        '/messages';
      authorization = 'Bearer ' + settings.WA_TOKEN;
      body = {
        messaging_product: 'whatsapp',
        to: peer,
        type: 'text',
        text: { body: text },
      };
      break;
    default:
      return false;
  }
  if (file) {
    const media = await upload(channel, peer, file, settings, request);
    if (channel === 'telegram') {
      url = url.replace(
        '/sendMessage',
        media.has('photo') ? '/sendPhoto' : '/sendDocument',
      );
      body = media;
      if (text) body.set('caption', text);
    }
    if (channel === 'max') body = { ...(text && { text }), attachments: media };
    if (channel === 'vk') body.set('attachment', media);
    if (channel === 'whatsapp') {
      if (text) media[media.type].caption = text;
      body = { messaging_product: 'whatsapp', to: peer, ...media };
    }
  }
  const multipart = body instanceof FormData;
  const response = await request(url, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(12000),
    headers: {
      ...(authorization && { Authorization: authorization }),
      ...(!multipart &&
        channel !== 'vk' && { 'Content-Type': 'application/json' }),
    },
    body: multipart || channel === 'vk' ? body : JSON.stringify(body),
  });
  if (!response.ok) return false;
  const result = await response.json();
  return Boolean(
    {
      telegram: result.ok && result.result?.message_id,
      max: result.message?.body?.mid,
      vk: result.response,
      whatsapp: result.messages?.[0]?.id,
    }[channel],
  );
}
