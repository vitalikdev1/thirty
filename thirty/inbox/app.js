const select = (selector) => document.querySelector(selector);
const login = select('#login');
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
let key,
  current,
  generation = 0;

async function api(path, text) {
  const response = await fetch('/threads' + path, {
    headers: { Authorization: 'Bearer ' + key },
    ...(text && { method: 'POST', body: JSON.stringify({ text }) }),
  });
  if (!response.ok) throw new Error();
  if (!text) return response.json();
}

function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

async function refresh() {
  const version = ++generation;
  try {
    const threads = await api('');
    if (version !== generation) return;
    login.hidden = true;
    select('main').hidden = false;
    select('nav').replaceChildren(
      ...threads.map((thread) => {
        const label = channels[thread.channel] + ' · ' + thread.name;
        const button = element('button', label);
        button.append(element('small', thread.text));
        button.classList.toggle('active', current === thread.id);
        button.onclick = () => {
          drafts.set(current, draft.value);
          current = thread.id;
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
    if (!current) return;
    const messages = await api('/' + current);
    if (version !== generation) return;
    const bottom =
      history.scrollHeight - history.scrollTop - history.clientHeight < 30;
    history.replaceChildren(
      ...messages.map((message) => {
        const bubble = element('p', message.text);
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
    if (version === generation)
      status.textContent =
        'Не удалось загрузить сообщения. Проверьте ключ и соединение.';
  }
}

login.onsubmit = (event) => {
  event.preventDefault();
  key = select('input').value.trim();
  select('input').value = '';
  status.textContent = '';
  refresh();
};
select('#exit').onclick = () => location.reload();
reply.onsubmit = async (event) => {
  event.preventDefault();
  if (!draft.value.trim() || draft.disabled) return;
  const target = current;
  draft.disabled = select('#reply button').disabled = true;
  status.textContent = '';
  try {
    await api('/' + target, draft.value.trim());
    drafts.delete(target);
    if (target === current) draft.value = '';
    await refresh();
  } catch {
    status.textContent =
      'Отправка не подтверждена. Перед повтором проверьте диалог.';
  } finally {
    draft.disabled = select('#reply button').disabled = false;
  }
};
setInterval(() => {
  if (login.hidden && !document.hidden) refresh();
}, 5000);
