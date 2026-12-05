// common.js: спільні функції сторінок
function esc(value) {                                  // екранування тексту перед вставкою в HTML (захист від XSS)
    return String(value ?? '').replace(/[&<>"']/g, ch => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
}
function formatDate(value) {
    const d = new Date(value);
    return isNaN(d) ? '' : d.toLocaleDateString('uk-UA');
}
function formatDateTime(value) {
    const d = new Date(value);
    return isNaN(d) ? '' : d.toLocaleString('uk-UA');
}

// Усі запити автоматично передають заголовок X-User-Id поточного користувача
async function api(url, options) {
    options = options || {};
    const headers = Object.assign({}, options.headers);
    const uid = currentUserId();
    if (uid) headers['X-User-Id'] = uid;
    const res = await fetch(url, Object.assign({}, options, { headers }));
    let data = null;
    try { data = await res.json(); } catch (e) { /* відповідь без тіла */ }
    if (!res.ok) throw new Error((data && data.error) || ('HTTP ' + res.status));
    return data;
}
function sendJson(method, url, body) {
    return api(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
}
function postJson(url, body) { return sendJson('POST', url, body); }
function putJson(url, body) { return sendJson('PUT', url, body); }

// Міста для вибору координат (широта, довгота)
const CITIES = [
    { name: 'Київ', lat: 50.45, lon: 30.52 }, { name: 'Львів', lat: 49.84, lon: 24.03 },
    { name: 'Харків', lat: 49.99, lon: 36.23 }, { name: 'Одеса', lat: 46.48, lon: 30.73 },
    { name: 'Дніпро', lat: 48.46, lon: 35.04 }, { name: 'Запоріжжя', lat: 47.84, lon: 35.14 },
    { name: 'Вінниця', lat: 49.23, lon: 28.47 }, { name: 'Івано-Франківськ', lat: 48.92, lon: 24.71 },
    { name: 'Чернівці', lat: 48.29, lon: 25.94 }, { name: 'Полтава', lat: 49.59, lon: 34.55 },
    { name: 'Ужгород', lat: 48.62, lon: 22.30 }, { name: 'Луцьк', lat: 50.75, lon: 25.33 }
];

// ---- вибір поточного користувача (імітація входу) ----
const USER_KEY = 'blog_user_id';
const ROLE_UA = { admin: 'адміністратор', author: 'автор', reader: 'читач' };
let users = [];
function currentUserId() { try { return localStorage.getItem(USER_KEY) || ''; } catch (e) { return ''; } }
function currentUser() { return users.find(u => u._id === currentUserId()) || null; }

async function refreshBadge() {                        // лічильник непрочитаних сповіщень у меню
    const b = document.getElementById('notifBadge');
    if (!b) return;
    if (!currentUserId()) { b.style.display = 'none'; return; }
    try {
        const r = await api('/api/notifications?unread=true&limit=1');
        b.textContent = r.unread;
        b.style.display = r.unread ? 'inline-block' : 'none';
    } catch (e) { b.style.display = 'none'; }
}

async function initUserSelect(onChange) {
    users = await api('/api/users');
    const sel = document.getElementById('userSelect');
    sel.innerHTML = '<option value="">— оберіть користувача —</option>' + users.map(u =>
        `<option value="${esc(u._id)}">${esc(u.username)} (${esc(ROLE_UA[u.role] || u.role)})</option>`).join('');
    if (!currentUser()) { try { localStorage.removeItem(USER_KEY); } catch (e) { } }   // база могла бути перестворена
    sel.value = currentUserId();
    sel.onchange = () => {
        try { localStorage.setItem(USER_KEY, sel.value); } catch (e) { }
        refreshBadge();
        if (onChange) onChange();
    };
    refreshBadge();
}

function showMsg(id, text, kind) {
    const el = document.getElementById(id);
    el.className = 'msg ' + kind;
    el.textContent = text;
    el.style.display = text ? 'block' : 'none';
}

// ---- єдине меню для всіх сторінок ----
(function buildNav() {
    const nav = document.querySelector('header nav');
    if (!nav) return;
    let page = location.pathname.split('/').pop() || 'index.html';
    if (page === 'post.html') page = 'index.html';
    const links = [['index.html', 'Стрічка'], ['add-post.html', 'Новий пост'], ['moderate.html', 'Модерація'],
                   ['nearby.html', 'Поруч'], ['analytics.html', 'Аналітика']];
    nav.innerHTML = links.map(([h, t]) => `<a href="${h}" class="${h === page ? 'active' : ''}">${t}</a>`).join('') +
        `<a href="notifications.html" class="${page === 'notifications.html' ? 'active' : ''}">Сповіщення ` +
        `<span id="notifBadge" class="badge-count" style="display:none">0</span></a>`;
})();