import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { matches, receive, send } from './channels.mjs';

export function createInbox(settings, request = fetch) {
  const origin = new URL(settings.CRM_ORIGIN).origin;
  if (!origin.startsWith('https://') || !(settings.INBOX_KEY?.length >= 32))
    throw new Error('Set HTTPS CRM_ORIGIN and INBOX_KEY (32+ characters)');
  const database = new DatabaseSync(settings.DATABASE || 'inbox.sqlite');
  database.exec(`
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY, channel TEXT NOT NULL, peer TEXT NOT NULL,
      external TEXT, name TEXT, text TEXT NOT NULL, time INTEGER NOT NULL,
      UNIQUE(channel, peer, external)
    );
    CREATE INDEX IF NOT EXISTS history ON messages(channel, peer, id);
  `);
  const insert = database.prepare(`
    INSERT INTO messages(channel,peer,external,name,text,time) VALUES (?,?,?,?,?,?)
    ON CONFLICT(channel,peer,external) DO NOTHING`);
  const files = new Map(
    ['index.html', 'app.js', 'style.css'].map((file, index) => [
      index ? '/' + file : '/',
      [
        readFileSync(new URL(file, import.meta.url)),
        ['text/html', 'text/javascript', 'text/css'][index],
      ],
    ]),
  );
  const server = createServer(async (incoming, response) => {
    function finish(status, data = '', type = 'text/plain') {
      response.writeHead(status, {
        'Content-Type': type + '; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Security-Policy':
          "default-src 'self'; base-uri 'none'; frame-ancestors " + origin,
        'X-Content-Type-Options': 'nosniff',
      });
      response.end(data);
    }
    function json(data) {
      finish(200, JSON.stringify(data), 'application/json');
    }
    try {
      const { pathname, searchParams } = new URL(
        incoming.url,
        'http://localhost',
      );
      const get = incoming.method === 'GET';
      if (get && files.has(pathname))
        return finish(200, ...files.get(pathname));
      if (
        get &&
        pathname === '/hooks/whatsapp' &&
        searchParams.get('hub.mode') === 'subscribe' &&
        matches(searchParams.get('hub.verify_token'), settings.WA_VERIFY_TOKEN)
      )
        return finish(200, searchParams.get('hub.challenge'));

      const hook = pathname.match(/^\/hooks\/(telegram|max|vk|whatsapp)$/);
      if (
        !hook &&
        !matches(incoming.headers.authorization, 'Bearer ' + settings.INBOX_KEY)
      )
        return finish(401);
      const chunks = [];
      let size = 0;
      for await (const chunk of incoming) {
        size += chunk.length;
        if (size > 1048576) return finish(413);
        chunks.push(chunk);
      }
      const raw = Buffer.concat(chunks);
      if (hook && incoming.method === 'POST') {
        const result = receive(hook[1], incoming.headers, raw, settings);
        if (!result) return finish(403);
        for (const message of result.messages)
          insert.run(...message, Date.now());
        return finish(200, result.response);
      }
      if (get && pathname === '/threads')
        return json(
          database
            .prepare(
              `
          SELECT first.id,first.name,last.channel,last.peer,last.text,last.time
          FROM (SELECT min(id) start,max(id) end FROM messages GROUP BY channel,peer) threads
          JOIN messages first ON first.id=threads.start
          JOIN messages last ON last.id=threads.end ORDER BY last.id DESC`,
            )
            .all(),
        );

      const route = pathname.match(/^\/threads\/(\d+)$/);
      if (!route) return finish(404);
      const thread = database
        .prepare(
          'SELECT channel,peer FROM messages WHERE id=? AND external IS NOT NULL',
        )
        .get(route[1]);
      if (!thread) return finish(404);
      if (get)
        return json(
          database
            .prepare(
              `
          SELECT id,text,time,external IS NULL outgoing FROM messages
          WHERE channel=? AND peer=? ORDER BY id DESC LIMIT 200
        `,
            )
            .all(thread.channel, thread.peer)
            .reverse(),
        );
      if (incoming.method !== 'POST') return finish(405);
      const text = JSON.parse(raw)?.text;
      if (typeof text !== 'string' || !text.trim() || text.length > 4000)
        return finish(400);
      try {
        if (!(await send(thread, text, settings, request))) return finish(502);
      } catch {
        return finish(502);
      }
      insert.run(thread.channel, thread.peer, null, null, text, Date.now());
      return finish(200);
    } catch (error) {
      finish(error instanceof SyntaxError ? 400 : 500);
    }
  });
  server.on('close', () => database.close());
  return server;
}

if (import.meta.main)
  createInbox(process.env).listen(
    Number(process.env.PORT || 8787),
    '127.0.0.1',
  );
