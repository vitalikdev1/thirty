import { session } from './crm.mjs';
import { LIMIT, detect, download } from './media.mjs';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { matches, receive, send } from './channels.mjs';

export function createInbox(settings, request = fetch) {
  const origin = new URL(settings.CRM_ORIGIN).origin;
  if (!origin.startsWith('https://') || !settings.WORKSPACE_ID)
    throw new Error('Set HTTPS CRM_ORIGIN and WORKSPACE_ID');
  const database = new DatabaseSync(settings.DATABASE || 'inbox.sqlite');
  database.exec(`
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY, channel TEXT NOT NULL, peer TEXT NOT NULL,
      external TEXT, name TEXT, text TEXT NOT NULL, time INTEGER NOT NULL,
      UNIQUE(channel, peer, external)
    );
CREATE TABLE IF NOT EXISTS workspace (id INTEGER PRIMARY KEY, workspace TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS links (channel TEXT, peer TEXT, person TEXT NOT NULL, PRIMARY KEY(channel,peer));
CREATE TABLE IF NOT EXISTS files (id INTEGER PRIMARY KEY, message INTEGER NOT NULL, name TEXT NOT NULL, source TEXT, bytes BLOB);
CREATE INDEX IF NOT EXISTS attachments ON files(message);
    CREATE INDEX IF NOT EXISTS history ON messages(channel, peer, id);
  `);
  database
    .prepare('INSERT OR IGNORE INTO workspace VALUES(1,?)')
    .run(settings.WORKSPACE_ID);
  if (
    database.prepare('SELECT workspace FROM workspace WHERE id=1').get()
      .workspace !== settings.WORKSPACE_ID
  ) {
    database.close();
    throw new Error('Workspace mismatch');
  }
  const insert = database.prepare(`
    INSERT INTO messages(channel,peer,external,name,text,time) VALUES (?,?,?,?,?,?)
    ON CONFLICT(channel,peer,external) DO NOTHING`);
  function save(channel, peer, external, name, text, attachments) {
    database.exec('BEGIN');
    try {
      const result = insert.run(
        channel,
        peer,
        external,
        name,
        text,
        Date.now(),
      );
      if (result.changes)
        for (const attachment of attachments)
          database
            .prepare(
              'INSERT INTO files(message,name,source,bytes) VALUES(?,?,?,?)',
            )
            .run(
              result.lastInsertRowid,
              attachment.name,
              attachment.source ?? null,
              attachment.bytes ?? null,
            );
      database.exec('COMMIT');
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
  }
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
      const user = hook
        ? null
        : await session(incoming.headers, settings, request);
      if (!hook && !user) return finish(401);
      if (!hook && !get && incoming.headers.origin !== origin)
        return finish(403);
      const chunks = [];
      let size = 0;
      for await (const chunk of incoming) {
        size += chunk.length;
        if (size > (hook ? 1048576 : LIMIT + 32768)) return finish(413);
        chunks.push(chunk);
      }
      const raw = Buffer.concat(chunks);
      if (hook && incoming.method === 'POST') {
        const result = receive(hook[1], incoming.headers, raw, settings);
        if (!result) return finish(403);
        for (const message of result.messages) save(...message);
        return finish(200, result.response);
      }
      if (!user) return finish(405);
      if (get && pathname === '/people') {
        const term = searchParams.get('q')?.trim();
        return json(term && term.length <= 100 ? await user.search(term) : []);
      }
      if (get && pathname === '/threads') {
        const rows = database
          .prepare(
            `
    SELECT first.id,first.name,last.channel,last.peer,last.text,last.time,links.person
    FROM (SELECT min(id) start,max(id) end FROM messages GROUP BY channel,peer) threads
    JOIN messages first ON first.id=threads.start
    JOIN messages last ON last.id=threads.end
    LEFT JOIN links ON last.channel=links.channel AND last.peer=links.peer ORDER BY last.id DESC`,
          )
          .all();
        const people = await user.visible([
          ...new Set(rows.map((row) => row.person).filter(Boolean)),
        ]);
        return json(
          rows
            .filter((row) => !row.person || people.has(row.person))
            .map((row) => ({ ...row, person: people.get(row.person) })),
        );
      }
      const route = pathname.match(
        /^\/threads\/(\d+)(?:\/(person|files\/(\d+)))?$/,
      );
      if (!route) return finish(404);
      const thread = database
        .prepare(
          `SELECT channel,peer,person FROM messages LEFT JOIN links USING(channel,peer)
 WHERE messages.id=? AND external IS NOT NULL`,
        )
        .get(route[1]);
      if (!thread) return finish(404);
      if (
        thread.person &&
        !(await user.visible([thread.person])).has(thread.person)
      )
        return finish(403);
      if (route[2] === 'person' && incoming.method === 'POST') {
        const { id } = JSON.parse(raw);
        if (id === null)
          database
            .prepare('DELETE FROM links WHERE channel=? AND peer=?')
            .run(thread.channel, thread.peer);
        else {
          if (typeof id !== 'string' || !(await user.visible([id])).has(id))
            return finish(403);
          database
            .prepare('INSERT OR REPLACE INTO links VALUES(?,?,?)')
            .run(thread.channel, thread.peer, id);
        }
        return finish(200);
      }
      if (route[3] && get) {
        const file = database
          .prepare(
            'SELECT files.* FROM files JOIN messages ON messages.id=files.message WHERE files.id=? AND channel=? AND peer=?',
          )
          .get(route[3], thread.channel, thread.peer);
        if (!file) return finish(404);
        const bytes = file.bytes
          ? Buffer.from(file.bytes)
          : await download(thread.channel, file.source, settings, request);
        const type = detect(bytes);
        if (!type) return finish(415);
        if (!file.bytes)
          database
            .prepare('UPDATE files SET bytes=?,source=NULL WHERE id=?')
            .run(bytes, file.id);
        response.setHeader('X-File-Type', type);
        response.setHeader(
          'Content-Disposition',
          'attachment; filename="attachment.' + type.split('/')[1] + '"',
        );
        return finish(200, bytes, 'application/octet-stream');
      }
      if (route[2]) return finish(405);
      if (get) {
        const messages = database
          .prepare(
            `SELECT id,text,time,external IS NULL outgoing FROM messages
 WHERE channel=? AND peer=? ORDER BY id DESC LIMIT 200`,
          )
          .all(thread.channel, thread.peer)
          .reverse();
        const attached = database.prepare(
          'SELECT id,name FROM files WHERE message=?',
        );
        return json(
          messages.map((message) => ({
            ...message,
            files: attached.all(message.id),
          })),
        );
      }
      if (incoming.method !== 'POST') return finish(405);
      let text, file, bytes;
      if (incoming.headers['content-type']?.startsWith('multipart/form-data')) {
        const form = await new Response(raw, {
          headers: { 'Content-Type': incoming.headers['content-type'] },
        }).formData();
        text = form.get('text') ?? '';
        const input = form.get('file');
        if (!(input instanceof File) || input.size > LIMIT) return finish(400);
        bytes = Buffer.from(await input.arrayBuffer());
        const type = detect(bytes);
        if (!type) return finish(415);
        const name = input.name
          .replace(/[^\p{L}\p{N} _.-]/gu, '_')
          .slice(0, 120);
        file = new File([bytes], name, { type });
      } else text = JSON.parse(raw)?.text;
      if (
        typeof text !== 'string' ||
        (!text.trim() && !file) ||
        text.length > (file ? 1024 : 4000)
      )
        return finish(400);
      try {
        if (!(await send(thread, text, settings, request, file)))
          return finish(502);
      } catch {
        return finish(502);
      }
      save(
        thread.channel,
        thread.peer,
        null,
        null,
        text,
        file ? [{ name: file.name, bytes }] : [],
      );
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
