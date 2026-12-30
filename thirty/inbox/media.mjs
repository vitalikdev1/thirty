export const LIMIT = 5 * 1024 * 1024;

export function detect(bytes) {
  if (bytes.subarray(0, 3).toString('hex') === 'ffd8ff') return 'image/jpeg';
  if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a')
    return 'image/png';
  if (bytes.subarray(0, 5).toString() === '%PDF-') return 'application/pdf';
}

export function attachments(channel, message) {
  const files = [];
  function add(source, name) {
    if (typeof source === 'string' && source)
      files.push({ source, name: String(name || 'Фото').slice(0, 180) });
  }
  if (channel === 'telegram') {
    add(message.photo?.at(-1)?.file_id);
    add(message.document?.file_id, message.document?.file_name || 'Документ');
  } else if (channel === 'whatsapp') {
    add(message.image?.id);
    add(message.document?.id, message.document?.filename || 'Документ');
  } else if (channel === 'vk') {
    for (const item of message.attachments ?? []) {
      if (item.type === 'doc') add(item.doc?.url, item.doc?.title);
      if (item.type === 'photo')
        add(
          item.photo?.orig_photo?.url ||
            item.photo?.sizes?.toSorted((a, b) => b.width - a.width)[0]?.url,
        );
    }
  } else if (channel === 'max') {
    for (const item of message.body?.attachments ?? [])
      if (['image', 'file'].includes(item.type))
        add(item.payload?.url, item.filename);
  }
  return files;
}

async function checked(request, url, options = {}) {
  const response = await request(url, {
    ...options,
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error('Media request failed');
  return response;
}

function trusted(value, domains) {
  const url = new URL(value);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    !domains.some(
      (domain) =>
        url.hostname === domain || url.hostname.endsWith('.' + domain),
    )
  )
    throw new Error('Unexpected media host');
  return url.href;
}

function graph(settings) {
  return 'https://graph.facebook.com/' + (settings.WA_VERSION || 'v23.0') + '/';
}

export async function download(channel, source, settings, request) {
  let url,
    headers = {};
  if (channel === 'telegram') {
    const token = 'bot' + settings.TELEGRAM_TOKEN;
    const metadata = await (
      await checked(
        request,
        'https://api.telegram.org/' +
          token +
          '/getFile?file_id=' +
          encodeURIComponent(source),
      )
    ).json();
    if (!metadata.result?.file_path) throw new Error('Missing file');
    url =
      'https://api.telegram.org/file/' +
      token +
      '/' +
      metadata.result.file_path;
  } else if (channel === 'whatsapp') {
    headers.Authorization = 'Bearer ' + settings.WA_TOKEN;
    const metadata = await (
      await checked(request, graph(settings) + encodeURIComponent(source), {
        headers,
      })
    ).json();
    url = trusted(metadata.url, [
      'lookaside.fbsbx.com',
      'lookaside.facebook.com',
    ]);
  } else {
    url = trusted(
      source,
      channel === 'vk'
        ? [
            'vk.com',
            'vk.ru',
            'userapi.com',
            'vkuserphoto.ru',
            'vkusercontent.ru',
            'vkuser.net',
          ]
        : ['max.ru', 'okcdn.ru', 'mycdn.me', 'oneme.ru', 'i.oneme.ru'],
    );
  }
  const response = await checked(request, url, { headers });
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > LIMIT) throw new Error('File too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function upload(channel, peer, file, settings, request) {
  const image = file.type.startsWith('image/');
  const form = new FormData();
  const post = async (url, body, headers = {}) =>
    (await checked(request, url, { method: 'POST', headers, body })).json();
  if (channel === 'telegram') {
    const field = image ? 'photo' : 'document';
    form.set(field, file);
    form.set('chat_id', peer);
    return form;
  }
  if (channel === 'whatsapp') {
    form.set('messaging_product', 'whatsapp');
    form.set('file', file);
    form.set('type', file.type);
    const { id } = await post(
      graph(settings) + settings.WA_PHONE_ID + '/media',
      form,
      { Authorization: 'Bearer ' + settings.WA_TOKEN },
    );
    if (!id) throw new Error('Missing media ID');
    const type = image ? 'image' : 'document';
    return { type, [type]: { id, ...(!image && { filename: file.name }) } };
  }
  if (channel === 'max') {
    const type = image ? 'image' : 'file';
    const headers = { Authorization: settings.MAX_TOKEN };
    const target = await post(
      'https://platform-api2.max.ru/uploads?type=' + type,
      undefined,
      headers,
    );
    form.set('data', file);
    const result = await post(
      trusted(target.url, ['max.ru', 'oneme.ru', 'okcdn.ru', 'mycdn.me']),
      form,
    );
    const token = result.token || target.token;
    if (!token && !result.photos) throw new Error('Missing token');
    return [{ type, payload: token ? { token } : { photos: result.photos } }];
  }
  const vk = async (method, fields) => {
    const data = await post(
      'https://api.vk.com/method/' + method,
      new URLSearchParams({
        access_token: settings.VK_TOKEN,
        v: '5.199',
        ...fields,
      }),
    );
    if (!data.response) throw new Error('VK upload failed');
    return data.response;
  };
  const target = await vk(
    (image ? 'photos' : 'docs') + '.getMessagesUploadServer',
    { peer_id: peer, ...(!image && { type: 'doc' }) },
  );
  form.set(image ? 'photo' : 'file', file);
  const result = await post(
    trusted(target.upload_url, [
      'vk.com',
      'vk.ru',
      'userapi.com',
      'vkuserphoto.ru',
      'vkusercontent.ru',
      'vkuser.net',
    ]),
    form,
  );
  const saved = image
    ? (
        await vk('photos.saveMessagesPhoto', {
          photo: result.photo,
          server: result.server,
          hash: result.hash,
        })
      )[0]
    : (await vk('docs.save', { file: result.file, title: file.name })).doc;
  if (!saved?.id || !saved.owner_id) throw new Error('Missing attachment');
  return (
    (image ? 'photo' : 'doc') +
    saved.owner_id +
    '_' +
    saved.id +
    (saved.access_key ? '_' + saved.access_key : '')
  );
}
