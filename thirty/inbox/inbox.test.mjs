import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import { createInbox } from './server.mjs';

const settings = {
  CRM_ORIGIN: 'https://crm.example.com',
  WORKSPACE_ID: 'workspace',
  DATABASE: ':memory:',
  TELEGRAM_TOKEN: 'token',
  TELEGRAM_SECRET: 'secret',
  MAX_TOKEN: 'token',
  MAX_SECRET: 'secret',
  VK_TOKEN: 'token',
  VK_SECRET: 'secret',
  VK_GROUP_ID: '7',
  VK_CONFIRMATION: 'confirm',
  WA_APP_SECRET: 'secret',
  WA_PHONE_ID: '77',
  WA_TOKEN: 'token',
  WA_VERIFY_TOKEN: 'verify',
};
const operator = {
  origin: settings.CRM_ORIGIN,
  cookie: '__Host-twenty-session=test; other=no',
  'x-twenty-session-cookie': '1',
};
function identity(workspace = 'workspace') {
  return Response.json({
    data: {
      currentUser: {
        id: 'user',
        workspaceMember: { id: 'member' },
        currentWorkspace: { id: workspace, activationStatus: 'ACTIVE' },
      },
    },
  });
}
const whatsapp = {
  entry: [
    {
      changes: [
        {
          value: {
            metadata: { phone_number_id: '77' },
            messages: [{ from: '42', id: 'in', text: { body: 'hello' } }],
          },
        },
      ],
    },
  ],
};
const cases = [
  [
    'max',
    {
      update_type: 'message_created',
      message: {
        sender: { user_id: 42 },
        recipient: { chat_type: 'dialog' },
        body: { mid: 'in', text: 'hello' },
      },
    },
    { 'X-Max-Bot-Api-Secret': 'secret' },
    { message: { body: { mid: 'out' } } },
    'platform-api2.max.ru',
  ],
  [
    'telegram',
    {
      message: {
        chat: { type: 'private', id: 42 },
        message_id: 12,
        text: 'hello',
      },
    },
    { 'X-Telegram-Bot-Api-Secret-Token': 'secret' },
    { ok: true, result: { message_id: 13 } },
    'api.telegram.org',
  ],
  [
    'vk',
    {
      group_id: 7,
      secret: 'secret',
      type: 'message_new',
      object: { message: { peer_id: 42, from_id: 42, id: 12, text: 'hello' } },
    },
    {},
    { response: 13 },
    'api.vk.com',
  ],
  [
    'whatsapp',
    whatsapp,
    {
      'X-Hub-Signature-256':
        'sha256=' +
        createHmac('sha256', 'secret')
          .update(JSON.stringify(whatsapp))
          .digest('hex'),
    },
    { messages: [{ id: 'out' }] },
    'graph.facebook.com',
  ],
];

for (const [channel, event, headers, success, host] of cases) {
  test(channel + ' private inbox and reply', async (context) => {
    const calls = [];
    const server = createInbox(settings, async (url, options) => {
      if (url.endsWith('/metadata')) return identity();
      calls.push({
        url: new URL(url),
        body:
          channel === 'vk'
            ? Object.fromEntries(options.body)
            : JSON.parse(options.body),
      });
      return Response.json(calls.length === 1 ? success : { error: 'failure' });
    }).listen(0, '127.0.0.1');
    context.after(() => server.close());
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + server.address().port;
    const api = (path, body) =>
      fetch(base + '/threads' + path, {
        headers: operator,
        ...(body && { method: 'POST', body: JSON.stringify(body) }),
      });
    assert.equal((await fetch(base + '/threads')).status, 401);
    const hook = base + '/hooks/' + channel;
    assert.equal(
      (await fetch(hook, { method: 'POST', body: '{}' })).status,
      403,
    );
    if (channel === 'vk')
      assert.equal(
        await (
          await fetch(hook, {
            method: 'POST',
            body: JSON.stringify({ ...event, type: 'confirmation' }),
          })
        ).text(),
        'confirm',
      );
    if (channel === 'whatsapp')
      assert.equal(
        await (
          await fetch(
            hook +
              '?hub.mode=subscribe&hub.verify_token=verify&hub.challenge=123',
          )
        ).text(),
        '123',
      );
    for (let i = 0; i < 2; i++)
      assert.equal(
        (
          await fetch(hook, {
            method: 'POST',
            headers,
            body: JSON.stringify(event),
          })
        ).status,
        200,
      );
    const threads = await (await api('')).json();
    assert.equal(threads.length, 1);
    const path = '/' + threads[0].id;
    assert.equal((await api(path, { text: 'reply', peer: '99' })).status, 200);
    const { url, body } = calls[0];
    assert.equal(url.host, host);
    assert.equal(
      url.searchParams.get('user_id') ??
        body.chat_id ??
        body.peer_id ??
        body.to,
      '42',
    );
    assert.equal(body.text?.body ?? body.text ?? body.message, 'reply');
    assert.equal((await api(path, { text: 'failed' })).status, 502);
    const history = await (await api(path)).json();
    assert.deepEqual(
      history.map((row) => [row.text, row.outgoing]),
      [
        ['hello', 0],
        ['reply', 1],
      ],
    );
  });
}
test('session scope, person permissions, attachment upload, download and cache', async (context) => {
  let workspace = 'other',
    visible = true,
    downloads = 0;
  const pdf = Buffer.from('%PDF-1.7 example');
  const server = createInbox(
    { ...settings, OPERATOR_IDS: 'user' },
    async (url, options) => {
      if (url.endsWith('/metadata')) {
        assert.equal(options.headers.cookie, '__Host-twenty-session=test');
        return identity(workspace);
      }
      if (url.endsWith('/graphql')) {
        const { variables } = JSON.parse(options.body);
        const found =
          visible &&
          (variables.filter.and || variables.filter.id.in.includes('person'));
        return Response.json({
          data: {
            people: {
              edges: found
                ? [{ node: { id: 'person', name: { firstName: 'Анна' } } }]
                : [],
            },
          },
        });
      }
      if (url.includes('/getFile?'))
        return Response.json({ result: { file_path: 'docs/test.pdf' } });
      if (url.endsWith('/docs/test.pdf')) {
        downloads++;
        return new Response(pdf);
      }
      assert.ok(url.endsWith('/sendDocument'));
      assert.equal(options.body.get('chat_id'), '42');
      assert.equal(options.body.get('document').type, 'application/pdf');
      return Response.json({ ok: true, result: { message_id: 99 } });
    },
  ).listen(0, '127.0.0.1');
  context.after(() => server.close());
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const api = (path, body, headers = operator) =>
    fetch(base + path, { headers, ...(body && { method: 'POST', body }) });
  assert.equal((await api('/threads')).status, 401);
  workspace = 'workspace';
  assert.equal(
    (
      await api('/threads', null, {
        ...operator,
        origin: 'https://other.example',
      })
    ).status,
    401,
  );
  assert.equal(
    (await api('/threads', null, { cookie: operator.cookie })).status,
    401,
  );
  const event = JSON.stringify({
    message: {
      chat: { type: 'private', id: 42 },
      message_id: 1,
      document: { file_id: 'abc', file_name: 'a.pdf' },
    },
  });
  assert.equal((await api('/hooks/telegram', event, cases[1][2])).status, 200);
  const path = '/threads/1';
  assert.equal((await (await api('/people?q=Anna')).json())[0].id, 'person');
  assert.equal(
    (await api(path + '/person', JSON.stringify({ id: 'outside' }))).status,
    403,
  );
  assert.equal(
    (await api(path + '/person', JSON.stringify({ id: 'person' }))).status,
    200,
  );
  assert.equal((await (await api('/threads')).json())[0].person.name, 'Анна');
  const form = new FormData();
  form.append('file', new File([pdf], 'file.pdf'));
  assert.equal((await api(path, form)).status, 200);
  form.set('file', new File(['bad'], 'bad.pdf'));
  assert.equal((await api(path, form)).status, 415);
  const history = await (await api(path)).json();
  assert.equal(history.length, 2);
  for (const row of history) {
    assert.equal(row.files.length, 1);
    assert.equal(row.files[0].source, undefined);
    for (let i = 0; i < 2; i++)
      assert.deepEqual(
        Buffer.from(
          await (await api(path + '/files/' + row.files[0].id)).arrayBuffer(),
        ),
        pdf,
      );
  }
  assert.equal(downloads, 1);
  visible = false;
  assert.deepEqual(await (await api('/threads')).json(), []);
  assert.equal((await api(path)).status, 403);
  assert.equal((await api(path + '/files/1')).status, 403);
  assert.equal((await api(path + '/person', '{"id":null}')).status, 403);
  visible = true;
  assert.equal((await api(path + '/person', '{"id":null}')).status, 200);
  assert.equal((await (await api('/threads')).json())[0].person, undefined);
});

test('outgoing documents use provider upload IDs', async () => {
  const { send } = await import('./channels.mjs');
  for (const [channel, , , success] of cases) {
    const file = new File(['%PDF-1.7'], 'file.pdf', {
      type: 'application/pdf',
    });
    const request = async (url, { body }) => {
      if (url.endsWith('/media')) return Response.json({ id: 'media' });
      if (url.includes('/uploads?'))
        return Response.json({ url: 'https://upload.max.ru/file' });
      if (url.includes('upload.max.ru'))
        return Response.json({ token: 'media' });
      if (url.includes('getMessagesUploadServer'))
        return Response.json({
          response: { upload_url: 'https://upload.vk.com/file' },
        });
      if (url.includes('upload.vk.com')) return Response.json({ file: 'file' });
      if (url.endsWith('docs.save'))
        return Response.json({ response: { doc: { id: 123, owner_id: 42 } } });
      if (channel === 'vk') assert.equal(body.get('attachment'), 'doc42_123');
      if (channel === 'max')
        assert.equal(JSON.parse(body).attachments[0].payload.token, 'media');
      if (channel === 'whatsapp')
        assert.equal(JSON.parse(body).document.id, 'media');
      if (channel === 'telegram') assert.equal(body.get('caption'), 'caption');
      return Response.json(success);
    };
    assert.equal(
      await send({ channel, peer: '42' }, 'caption', settings, request, file),
      true,
    );
  }
});

test('reject untrusted download URLs before making a request', async () => {
  const { download } = await import('./media.mjs');
  let requested = false;
  await assert.rejects(
    download('max', 'https://max.ru.example.net/file', settings, () => {
      requested = true;
    }),
  );
  assert.equal(requested, false);
});
test('provider attachment events preserve each attachment without requiring text', async () => {
  const { receive } = await import('./channels.mjs');
  for (const [channel, fixture, headers] of cases) {
    const event = structuredClone(fixture);
    const auth = { ...headers };
    if (channel === 'telegram')
      Object.assign(event.message, {
        text: null,
        photo: [{ file_id: 'small' }, { file_id: 'full' }],
      });
    if (channel === 'vk')
      Object.assign(event.object.message, {
        text: '',
        attachments: [
          {
            type: 'photo',
            photo: { sizes: [{ width: 20, url: 'https://vk.com/p' }] },
          },
          { type: 'doc', doc: { title: 'a.pdf', url: 'https://vk.com/d' } },
        ],
      });
    if (channel === 'max')
      Object.assign(event.message.body, {
        text: null,
        attachments: [
          { type: 'image', payload: { url: 'https://max.ru/photo' } },
        ],
      });
    if (channel === 'whatsapp') {
      Object.assign(event.entry[0].changes[0].value.messages[0], {
        text: null,
        image: { id: 'full' },
      });
      auth['X-Hub-Signature-256'] =
        'sha256=' +
        createHmac('sha256', 'secret')
          .update(JSON.stringify(event))
          .digest('hex');
    }
    const { messages } = receive(
      channel,
      Object.fromEntries(new Headers(auth)),
      Buffer.from(JSON.stringify(event)),
      settings,
    );
    assert.equal(messages.length, 1);
    assert.equal(messages[0][5].length, channel === 'vk' ? 2 : 1);
  }
});
