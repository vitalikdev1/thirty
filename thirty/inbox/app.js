const select = (selector) => document.querySelector(selector);
const picker = select('#file');
const reply = select('#reply');
const draft = select('textarea');
const history = select('article');
const status = select('footer');
const channels = {
  max: 'MAX',
  telegram: 'Telegram',
  vk: 'ВК',
  whatsapp: 'WhatsApp',
};
const drafts = new Map();
let current,
  generation = 0;

async function api(path, body, binary = false) {
  const response = await fetch('./' + path, {
    headers: { 'x-twenty-session-cookie': '1' },
    signal: AbortSignal.timeout(120000),
    ...(body && {
      method: 'POST',
      body: body instanceof FormData ? body : JSON.stringify(body),
    }),
  });
  if (response.status === 401) {
    select('main').hidden = true;
    current = undefined;
    select('#contact').hidden = reply.hidden = true;
    select('nav').replaceChildren();
    select('#title').textContent = 'Выберите диалог';
    history.replaceChildren();
    drafts.clear();
    draft.value = picker.value = '';
    status.textContent = 'Войдите в CRM и проверьте доступ к переписке.';
    throw new Error();
  }
  if (!response.ok) throw new Error();
  if (binary)
    return new Blob([await response.arrayBuffer()], {
      type: response.headers.get('x-file-type'),
    });
  if (!body) return response.json();
}

function card(link, person) {
  link.href = '/object/person/' + encodeURIComponent(person.id);
  link.textContent = person.name;
  link.target = '_blank';
  link.rel = 'noopener';
}
async function linkPerson(id) {
  const target = current;
  try {
    await api('threads/' + target + '/person', { id });
    if (target === current) {
      select('#results').replaceChildren();
      select('#search').reset();
      await refresh();
    }
  } catch {
    status.textContent = 'Не удалось изменить привязку.';
  }
}
select('#unlink').onclick = () => linkPerson(null);
select('#search').onsubmit = async (event) => {
  event.preventDefault();
  const target = current;
  const term = select('#search input').value;
  try {
    const people = await api('people?q=' + encodeURIComponent(term));
    if (target !== current || term !== select('#search input').value) return;
    const results = select('#results');
    results.replaceChildren();
    if (!people.length) results.textContent = 'Клиенты не найдены';
    for (const person of people) {
      const link = element('a', '');
      card(link, person);
      const button = element('button', 'Привязать');
      button.onclick = () => linkPerson(person.id);
      results.append(link, button);
    }
  } catch {
    status.textContent = 'Поиск клиентов недоступен.';
  }
};

function attachmentButton(target, file) {
  const button = element('button', 'Скачать · ' + file.name);
  button.onclick = async () => {
    button.disabled = true;
    try {
      const blob = await api(
        'threads/' + target + '/files/' + file.id,
        null,
        true,
      );
      const link = element('a', '');
      link.href = URL.createObjectURL(blob);
      const dispositionName = blob.type.split('/')[1];
      link.download = file.name.replace(/\.[^.]*$/, '') + '.' + dispositionName;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    } catch {
      status.textContent =
        'Файл недоступен. Поддерживаются JPEG, PNG и PDF до 5 МБ.';
    } finally {
      button.disabled = false;
    }
  };
  return button;
}

function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

async function refresh() {
  const version = ++generation;
  try {
    const threads = await api('threads');
    if (version !== generation) return;

    if (select('main').hidden) status.textContent = '';
    select('main').hidden = false;
    select('nav').replaceChildren(
      ...threads.map((thread) => {
        const label =
          channels[thread.channel] +
          ' · ' +
          (thread.person?.name || thread.name);
        if (thread.id === current) {
          select('#title').textContent = label + ' (' + thread.peer + ')';
          select('#card').hidden = select('#unlink').hidden = !thread.person;
          select('#search').hidden = Boolean(thread.person);
          if (thread.person) card(select('#card'), thread.person);
        }
        const button = element('button', label);
        button.append(element('small', thread.text || 'Вложение'));
        button.classList.toggle('active', current === thread.id);
        button.onclick = () => {
          drafts.set(current, draft.value);
          current = thread.id;
          picker.value = '';
          select('#contact').hidden = false;
          select('#results').replaceChildren();
          select('#search').reset();
          select('#card').hidden = select('#unlink').hidden = true;
          select('#search').hidden = true;
          history.replaceChildren();
          select('#title').textContent = label + ' (' + thread.peer + ')';
          draft.value = drafts.get(current) || '';
          reply.hidden = false;
          status.textContent = '';
          refresh();
        };
        return button;
      }),
    );
    if (!threads.length)
      select('#title').textContent = 'Пока нет входящих сообщений';
    if (current && !threads.some((thread) => thread.id === current)) {
      current = undefined;
      history.replaceChildren();
      reply.hidden = select('#contact').hidden = true;
      select('#title').textContent = 'Выберите диалог';
    }
    if (!current) return;
    const messages = await api('threads/' + current);
    if (version !== generation) return;
    const bottom =
      history.scrollHeight - history.scrollTop - history.clientHeight < 30;
    history.replaceChildren(
      ...messages.map((message) => {
        const bubble = element('p', message.text);
        for (const file of message.files)
          bubble.append(attachmentButton(current, file));
        if (message.outgoing) bubble.className = 'sent';
        bubble.append(
          element(
            'small',
            (message.outgoing ? 'Вы · ' : '') +
              new Date(message.time).toLocaleString('ru'),
          ),
        );
        return bubble;
      }),
    );
    if (bottom) history.scrollTop = history.scrollHeight;
  } catch {
    if (version === generation && !status.textContent)
      status.textContent =
        'Не удалось загрузить сообщения. Проверьте соединение и права доступа.';
  }
}

refresh();
reply.onsubmit = async (event) => {
  event.preventDefault();
  const file = picker.files[0];
  if ((!draft.value.trim() && !file) || draft.disabled) return;
  if (file && (file.size > 5242880 || draft.value.length > 1024)) {
    status.textContent = 'Лимит файла 5 МБ, подписи — 1024 символа.';
    return;
  }
  const target = current;
  picker.disabled = draft.disabled = select('#reply button').disabled = true;
  status.textContent = '';
  try {
    const form = new FormData();
    form.set('text', draft.value.trim());
    if (file) form.set('file', file);
    await api('threads/' + target, file ? form : { text: draft.value.trim() });
    drafts.delete(target);
    if (target === current) picker.value = draft.value = '';
    await refresh();
  } catch {
    status.textContent =
      'Отправка не подтверждена. Перед повтором проверьте диалог.';
  } finally {
    picker.disabled = draft.disabled = select('#reply button').disabled = false;
  }
};
setInterval(() => {
  if (!document.hidden) refresh();
}, 5000);
