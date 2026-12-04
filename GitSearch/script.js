// ============================================================================
// Helpers
// ============================================================================
// localStorage throws in private mode, inside in-app browsers (Instagram,
// WhatsApp, etc.) and whenever cookies are blocked. A throw here used to kill
// the whole script, so the page loaded but nothing ever responded.
function loadBookmarks() {
  try {
    const parsed = JSON.parse(localStorage.getItem('gitSearchBookmarks') || '[]');
    return Array.isArray(parsed) ? parsed.filter(b => b && b.login) : [];
  } catch (error) {
    return [];
  }
}

function saveBookmarks(bookmarks) {
  try {
    localStorage.setItem('gitSearchBookmarks', JSON.stringify(bookmarks));
  } catch (error) {
    // Best effort only, the app keeps working without storage.
  }
}

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function esc(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, char => HTML_ESCAPES[char]);
}

function cleanQuery(value) {
  return String(value == null ? '' : value).trim().replace(/^@+/, '');
}

function compact(value) {
  const number = Number(value || 0);
  if (number < 1000) return String(number);
  if (number < 1000000) return `${(number / 1000).toFixed(number < 10000 ? 1 : 0).replace('.0', '')}k`;
  return `${(number / 1000000).toFixed(1).replace('.0', '')}m`;
}

// ============================================================================
// GitHub API (public, unauthenticated)
// ============================================================================
async function githubFetch(path, notFoundMessage) {
  let response;

  try {
    response = await fetch(`https://api.github.com${path}`, {
      headers: { Accept: 'application/vnd.github+json' }
    });
  } catch (networkError) {
    throw new Error("Could not reach GitHub. Check this device's connection, content blocker or VPN.");
  }

  if (response.status === 403 || response.status === 429) {
    const remaining = response.headers.get('X-RateLimit-Remaining');
    const resetAt = Number(response.headers.get('X-RateLimit-Reset')) * 1000;

    if (remaining === '0' || response.status === 429) {
      throw new Error(rateLimitMessage(resetAt));
    }
    throw new Error('GitHub refused the request. Please try again.');
  }

  if (response.status === 404) {
    throw new Error(notFoundMessage || 'GitHub could not find that.');
  }
  if (!response.ok) throw new Error(`GitHub request failed (${response.status}).`);

  return response.json();
}

function rateLimitMessage(resetAt) {
  const minutes = resetAt ? Math.ceil((resetAt - Date.now()) / 60000) : 0;

  if (minutes > 0) {
    return `GitHub's free rate limit is used up for this network. Try again in about ${minutes} minute${minutes === 1 ? '' : 's'}.`;
  }
  return "GitHub's free rate limit is used up for this network. Please try again in a few minutes.";
}

// ============================================================================
// State Management
// ============================================================================
const appState = {
  _currentUser: null,
  _currentRepos: [],
  _bookmarks: loadBookmarks(),
  _activeView: 'search',
  _lastResults: null,

  get currentUser() { return this._currentUser; },
  get currentRepos() { return this._currentRepos; },
  get bookmarks() { return this._bookmarks; },
  get activeView() { return this._activeView; },
  get lastResults() { return this._lastResults; },

  set activeView(viewName) {
    this._activeView = viewName;
    updateNavigationView(viewName);
  },

  setUserData(user, repos) {
    this._currentUser = user;
    this._currentRepos = repos;
    renderSearchProfile();
  },

  setLastResults(results) {
    this._lastResults = results;
  },

  toggleBookmark(username) {
    const index = this._bookmarks.findIndex(b => b.login.toLowerCase() === username.toLowerCase());
    if (index > -1) {
      this._bookmarks.splice(index, 1);
      showToast('Bookmark removed', 'info');
    } else {
      this._bookmarks.push({ login: username, savedAt: Date.now() });
      showToast('Added to bookmarks', 'success');
    }
    saveBookmarks(this._bookmarks);

    updateBookmarkCount();
    renderBookmarkToggleState(username);
    if (this._activeView === 'bookmarks') renderBookmarks();
  }
};

// ============================================================================
// DOM Elements
// ============================================================================
const searchInput = document.getElementById('searchInput');
const searchButton = document.querySelector('.search-button');
const searchContent = document.getElementById('searchContent');
const loadingContainer = document.getElementById('loadingContainer');
const views = document.querySelectorAll('.view');
const navItems = document.querySelectorAll('.nav-item');
const toastContainer = document.getElementById('toastContainer');
const bookmarkCount = document.getElementById('bookmarkCount');

const compareUser1 = document.getElementById('compareUser1');
const compareUser2 = document.getElementById('compareUser2');
const compareBtn = document.getElementById('compareBtn');
const compareSetup = document.getElementById('compareSetup');
const compareResults = document.getElementById('compareResults');

const bookmarksContainer = document.getElementById('bookmarksContainer');
const trendingContainer = document.getElementById('trendingContainer');

// ============================================================================
// Initialization & Event Binding
// ============================================================================
document.addEventListener('DOMContentLoaded', () => {
  setupEventListeners();
  updateBookmarkCount();
  initMotion();
});

function setupEventListeners() {
  searchButton.addEventListener('click', () => handleSearch(searchInput.value));
  // keydown works with mobile virtual keyboards, keypress often does not
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') handleSearch(searchInput.value);
  });

  navItems.forEach(item => {
    item.addEventListener('click', () => {
      appState.activeView = item.dataset.view;
    });
  });

  compareBtn.addEventListener('click', () => {
    const u1 = cleanQuery(compareUser1.value);
    const u2 = cleanQuery(compareUser2.value);
    if (u1 && u2) {
      executeProfileComparison(u1, u2);
    } else {
      showToast('Please enter both usernames', 'error');
    }
  });

  // Search shortcuts
  document.querySelectorAll('.chip[data-username]').forEach(chip => {
    chip.addEventListener('click', () => {
      searchInput.value = chip.dataset.username;
      handleSearch(chip.dataset.username);
    });
  });
}

// ============================================================================
// View Orchestration
// ============================================================================
function updateNavigationView(viewName) {
  views.forEach(v => v.classList.remove('active'));
  navItems.forEach(item => item.classList.remove('active'));

  const targetView = document.getElementById(`${viewName}View`);
  const targetNavItem = document.querySelector(`[data-view="${viewName}"]`);

  if (targetView) targetView.classList.add('active');
  if (targetNavItem) targetNavItem.classList.add('active');

  if (viewName === 'trending') fetchTrendingDevelopers();
  if (viewName === 'bookmarks') renderBookmarks();
}

// ============================================================================
// Search: people + repositories for the same keyword
// ============================================================================
async function handleSearch(rawValue) {
  const query = cleanQuery(rawValue);

  if (!query) {
    showToast('Enter a username or keyword to search', 'error');
    return;
  }

  searchInput.value = query;
  loadingContainer.classList.remove('hidden');
  searchContent.innerHTML = '';

  const term = encodeURIComponent(query);

  const [peopleResult, repoResult] = await Promise.allSettled([
    githubFetch(`/search/users?q=${term}&per_page=8`, `No profiles match “${query}”.`),
    githubFetch(`/search/repositories?q=${term}&sort=stars&order=desc&per_page=12`, `No repositories match “${query}”.`)
  ]);

  const people = peopleResult.status === 'fulfilled' ? (peopleResult.value.items || []) : [];
  const repos = repoResult.status === 'fulfilled' ? (repoResult.value.items || []) : [];
  const failures = [peopleResult, repoResult].filter(r => r.status === 'rejected');

  loadingContainer.classList.add('hidden');

  if (failures.length === 2) {
    renderSearchErrorState(
      failures[0].reason.message || 'Search failed.',
      () => handleSearch(query)
    );
    return;
  }

  if (failures.length === 1) showToast(failures[0].reason.message, 'info');

  appState.setLastResults({ query, people, repos });
  renderSearchResults(query, people, repos);
  scrollToEl(searchContent);
}

function renderSearchResults(query, people, repos) {
  const peopleHtml = people.length
    ? `<div class="people-list">
          ${people.map(person => `
            <button class="person-row" data-login="${esc(person.login)}">
              <img class="person-avatar" src="${esc(person.avatar_url)}" alt="" loading="lazy" width="44" height="44">
              <span class="person-info">
                <span class="person-login">@${esc(person.login)}</span>
                <span class="person-type">${person.type === 'Organization' ? 'Organization' : 'Developer'}</span>
              </span>
              <span class="person-cta">Open profile →</span>
            </button>
          `).join('')}
       </div>`
    : '<p class="nothing">No profiles match this search.</p>';

  const reposHtml = repos.length
    ? `<div class="repos-grid">
          ${repos.map(repo => `
            <a class="repo-card" href="${esc(repo.html_url)}" target="_blank" rel="noreferrer">
              <div class="repo-header"><h3>${esc(repo.name)}</h3></div>
              <div class="repo-owner">${esc(repo.owner ? repo.owner.login : '')}</div>
              <p class="repo-desc">${repo.description ? esc(repo.description) : 'No description provided.'}</p>
              <div class="repo-footer">
                ${repo.language ? `<span class="lang">${esc(repo.language)}</span><span class="dot"></span>` : ''}
                <span>★ ${esc(compact(repo.stargazers_count))}</span>
                <span class="dot"></span>
                <span>${esc(compact(repo.forks_count))} forks</span>
              </div>
            </a>
          `).join('')}
       </div>`
    : '<p class="nothing">No repositories match this search.</p>';

  searchContent.innerHTML = `
    <div class="results-head">
      <h2>Results for “${esc(query)}”</h2>
      <button class="link-btn" id="clearResultsBtn">Clear</button>
    </div>

    <section class="result-block">
      <h3 class="block-title">People <span>${people.length}</span></h3>
      ${peopleHtml}
    </section>

    <section class="result-block">
      <h3 class="block-title">Repositories <span>${repos.length}</span></h3>
      ${reposHtml}
    </section>
  `;

  document.getElementById('clearResultsBtn').addEventListener('click', () => {
    searchInput.value = '';
    searchInput.focus();
    searchContent.innerHTML = '';
    appState.setLastResults(null);
  });

  searchContent.querySelectorAll('.person-row').forEach(row => {
    row.addEventListener('click', () => loadProfile(row.dataset.login));
  });

  revealIn(searchContent.querySelectorAll('.result-block'), { y: 18 });
  revealIn(searchContent.querySelectorAll('.person-row, .repo-card'), { y: 14, stagger: .03 });
}

// ============================================================================
// Profile
// ============================================================================
async function loadProfile(login) {
  const username = cleanQuery(login);
  if (!username) return;

  loadingContainer.classList.remove('hidden');
  searchContent.innerHTML = '';

  try {
    const user = await githubFetch(
      `/users/${encodeURIComponent(username)}`,
      'No GitHub account matches that username.'
    );

    let repos = [];
    try {
      repos = await githubFetch(`/users/${encodeURIComponent(username)}/repos?sort=updated&per_page=9`);
    } catch (repoError) {
      showToast(repoError.message, 'info');
    }

    appState.setUserData(user, repos);
    scrollToEl(searchContent);
  } catch (error) {
    renderSearchErrorState(error.message || 'Failed to communicate with GitHub.', () => loadProfile(username));
  } finally {
    loadingContainer.classList.add('hidden');
  }
}

function renderSearchProfile() {
  const user = appState.currentUser;
  const repos = appState.currentRepos;
  if (!user) return;

  const isBookmarked = appState.bookmarks.some(b => b.login.toLowerCase() === user.login.toLowerCase());
  const hasResults = Boolean(appState.lastResults);

  searchContent.innerHTML = `
    ${hasResults ? '<div class="back-row"><button class="link-btn" id="backToResults">← Back to results</button></div>' : ''}

    <div class="user-card">
      <div class="user-header">
        <div class="user-avatar">
          <img src="${esc(user.avatar_url)}" alt="${esc(user.login)}" width="116" height="116">
        </div>
        <div class="user-main-info">
          <h1>${esc(user.name || user.login)}</h1>
          <a href="${esc(user.html_url)}" target="_blank" rel="noreferrer" class="username-link">@${esc(user.login)}</a>
          ${user.bio ? `<p class="bio">${esc(user.bio)}</p>` : ''}

          <div class="user-meta">
            ${user.location ? `<span>${esc(user.location)}</span>` : ''}
            ${user.company ? `<span>${esc(user.company)}</span>` : ''}
            ${user.created_at ? `<span>Joined ${new Date(user.created_at).getFullYear()}</span>` : ''}
            ${user.blog ? `<a class="username-link" href="${esc(user.blog.startsWith('http') ? user.blog : `https://${user.blog}`)}" target="_blank" rel="noreferrer">${esc(user.blog.replace(/^https?:\/\//, ''))}</a>` : ''}
          </div>
        </div>
      </div>

      <div class="stats-grid">
        <div class="stat-card">
          <div class="stat-value" data-count="${esc(user.public_repos)}">${esc(user.public_repos)}</div>
          <div class="stat-label">Public repositories</div>
        </div>
        <div class="stat-card">
          <div class="stat-value" data-count="${esc(user.followers)}">${esc(user.followers)}</div>
          <div class="stat-label">Followers</div>
        </div>
        <div class="stat-card">
          <div class="stat-value" data-count="${esc(user.following)}">${esc(user.following)}</div>
          <div class="stat-label">Following</div>
        </div>
      </div>

      <button id="profileBookmarkBtn" class="btn btn-primary ${isBookmarked ? 'bookmarked' : ''}">
        ${isBookmarked ? '★ Remove bookmark' : '☆ Bookmark'}
      </button>
    </div>

    <div class="repos-section">
      <h2>Recent repositories</h2>
      <div class="repos-grid">
        ${repos.length ? repos.map(repo => `
          <a href="${esc(repo.html_url)}" target="_blank" rel="noreferrer" class="repo-card">
            <div class="repo-header">
              <h3>${esc(repo.name)}</h3>
            </div>
            <p class="repo-desc">${repo.description ? esc(repo.description) : 'No description provided for this repository.'}</p>
            <div class="repo-footer">
              ${repo.language ? `<span class="lang">${esc(repo.language)}</span><span class="dot"></span>` : ''}
              <span>★ ${esc(compact(repo.stargazers_count))}</span>
            </div>
          </a>
        `).join('') : '<p class="nothing">No public repositories found.</p>'}
      </div>
    </div>
  `;

  document.getElementById('profileBookmarkBtn').addEventListener('click', () => {
    appState.toggleBookmark(user.login);
  });

  const backBtn = document.getElementById('backToResults');
  if (backBtn) {
    backBtn.addEventListener('click', () => {
      const results = appState.lastResults;
      if (!results) return;
      renderSearchResults(results.query, results.people, results.repos);
    });
  }

  revealIn(searchContent.querySelectorAll('.user-card'), { y: 18 });
  revealIn(searchContent.querySelectorAll('.stat-card'), { y: 14, stagger: .04 });
  revealIn(searchContent.querySelectorAll('.repo-card'), { y: 18, stagger: .03 });
}

function renderSearchErrorState(message, retry) {
  searchContent.innerHTML = `
    <div class="empty-state error-state">
      <h2>Couldn't load that</h2>
      <p>${esc(message)}</p>
      <button id="retrySearchBtn" class="btn">Try again</button>
    </div>
  `;

  document.getElementById('retrySearchBtn').addEventListener('click', () => {
    if (typeof retry === 'function') retry();
  });
}

// ============================================================================
// Bookmarks
// ============================================================================
function updateBookmarkCount() {
  bookmarkCount.textContent = appState.bookmarks.length;
}

function renderBookmarkToggleState(username) {
  const btn = document.getElementById('profileBookmarkBtn');
  if (!btn || !appState.currentUser || appState.currentUser.login.toLowerCase() !== username.toLowerCase()) return;

  const isBookmarked = appState.bookmarks.some(b => b.login.toLowerCase() === username.toLowerCase());
  btn.className = `btn btn-primary ${isBookmarked ? 'bookmarked' : ''}`;
  btn.textContent = isBookmarked ? '★ Remove bookmark' : '☆ Bookmark';
}

function renderBookmarks() {
  if (!appState.bookmarks.length) {
    bookmarksContainer.innerHTML = `
      <div class="empty-state">
        <h2>Nothing saved yet</h2>
        <p>Bookmarked developers will appear here.</p>
      </div>
    `;
    return;
  }

  bookmarksContainer.innerHTML = `
    <div class="results-head">
      <h2>Saved developers <span>${appState.bookmarks.length}</span></h2>
    </div>
    <div class="bookmarks-grid" style="margin-top:20px">
      ${appState.bookmarks.map(b => `
        <div class="bookmark-card">
          <h3>@${esc(b.login)}</h3>
          <button class="btn view-profile-btn" data-username="${esc(b.login)}">View profile</button>
          <button class="btn remove-bookmark-btn" data-username="${esc(b.login)}">Remove</button>
        </div>
      `).join('')}
    </div>
  `;

  revealIn(bookmarksContainer.querySelectorAll('.bookmark-card'), { y: 16, stagger: .04 });

  bookmarksContainer.querySelectorAll('.view-profile-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      appState.activeView = 'search';
      searchInput.value = btn.dataset.username;
      loadProfile(btn.dataset.username);
    });
  });

  bookmarksContainer.querySelectorAll('.remove-bookmark-btn').forEach(btn => {
    btn.addEventListener('click', () => appState.toggleBookmark(btn.dataset.username));
  });
}

// ============================================================================
// Compare
// ============================================================================
async function executeProfileComparison(u1, u2) {
  compareSetup.classList.add('hidden');
  compareResults.classList.remove('hidden');
  compareResults.innerHTML = '<div class="empty-state"><p>Loading both profiles…</p></div>';

  try {
    const [user1, user2] = await Promise.all([
      githubFetch(`/users/${encodeURIComponent(u1)}`, `No GitHub account matches “${u1}”.`),
      githubFetch(`/users/${encodeURIComponent(u2)}`, `No GitHub account matches “${u2}”.`)
    ]);

    compareResults.innerHTML = `
      <div class="compare-grid">
        ${[user1, user2].map(user => `
          <div class="compare-profile">
            <img src="${esc(user.avatar_url)}" alt="${esc(user.login)}" width="84" height="84">
            <h3>${esc(user.name || user.login)}</h3>
            <a class="username-link" href="${esc(user.html_url)}" target="_blank" rel="noreferrer">@${esc(user.login)}</a>
            <div class="stats-grid">
              <div class="stat-card">
                <div class="stat-value">${esc(compact(user.followers))}</div>
                <div class="stat-label">Followers</div>
              </div>
              <div class="stat-card">
                <div class="stat-value">${esc(compact(user.public_repos))}</div>
                <div class="stat-label">Repositories</div>
              </div>
            </div>
          </div>
        `).join('')}
      </div>
      <div style="text-align:center; margin-top: 24px;">
        <button id="resetCompareBtn" class="ghost-btn">Compare different profiles</button>
      </div>
    `;

    revealIn(compareResults.querySelectorAll('.compare-profile'), { y: 18 });
    document.getElementById('resetCompareBtn').addEventListener('click', resetCompareView);
  } catch (err) {
    showToast(err.message || 'Comparison failed', 'error');
    resetCompareView();
  }
}

function resetCompareView() {
  compareSetup.classList.remove('hidden');
  compareResults.classList.add('hidden');
  compareResults.innerHTML = '';
  compareUser1.value = '';
  compareUser2.value = '';
}

// ============================================================================
// Trending
// ============================================================================
async function fetchTrendingDevelopers() {
  trendingContainer.innerHTML = '<div class="empty-state"><p>Loading trending developers…</p></div>';

  try {
    const data = await githubFetch('/search/repositories?q=stars:%3E500+created:%3E2025-01-01&sort=stars&order=desc&per_page=25');

    const owners = new Map((data.items || []).map(item => [item.owner.login, item.owner]));
    const uniqueUsers = [...owners.values()].slice(0, 8);

    trendingContainer.innerHTML = `
      <div class="results-head">
        <h2>Trending developers</h2>
      </div>
      <div class="trending-grid">
        ${uniqueUsers.map(user => `
          <div class="trending-card" data-username="${esc(user.login)}" role="button" tabindex="0">
            <img src="${esc(user.avatar_url)}" alt="" loading="lazy" width="68" height="68">
            <h3>@${esc(user.login)}</h3>
            <p class="username-link">View profile →</p>
          </div>
        `).join('')}
      </div>
    `;

    revealIn(trendingContainer.querySelectorAll('.trending-card'), { y: 16, stagger: .03 });

    trendingContainer.querySelectorAll('.trending-card').forEach(card => {
      const open = () => {
        appState.activeView = 'search';
        searchInput.value = card.dataset.username;
        loadProfile(card.dataset.username);
      };
      card.addEventListener('click', open);
      card.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          open();
        }
      });
    });
  } catch (e) {
    trendingContainer.innerHTML = `
      <div class="empty-state error-state">
        <h2>Couldn't load trending</h2>
        <p>${esc(e.message || 'Could not load trending developers.')}</p>
      </div>
    `;
  }
}

// ============================================================================
// Motion (GSAP + Lenis, both optional)
// ============================================================================
const reduceMotion = () =>
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function initMotion() {
  if (reduceMotion()) return;

  if (typeof window.Lenis !== 'undefined') {
    const lenis = new Lenis({ duration: 1.05, smoothWheel: true, touchMultiplier: 1.4 });
    window.__lenis = lenis;

    const step = time => {
      lenis.raf(time);
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  if (typeof window.gsap === 'undefined') return;

  // In a background tab rAF is throttled, so a started "from" tween would sit at
  // opacity 0. Skip the entrance and leave the page in its final state instead.
  if (document.hidden) return;

  const intro = gsap.timeline({ defaults: { ease: 'power2.out' } });
  intro
    .from('.topbar', { y: -14, opacity: 0, duration: .6 })
    .from('.hero h1', { y: 22, opacity: 0, duration: .7 }, '-=.35')
    .from('.hero-copy', { y: 16, opacity: 0, duration: .6 }, '-=.5')
    .from('.search-panel', { y: 20, opacity: 0, duration: .7 }, '-=.45')
    .from('.start-grid', { y: 14, opacity: 0, duration: .6 }, '-=.45');
}

function revealIn(elements, options = {}) {
  if (document.hidden || reduceMotion() || typeof window.gsap === 'undefined' || !elements || !elements.length) return;

  gsap.from(elements, {
    y: options.y == null ? 18 : options.y,
    opacity: 0,
    duration: options.duration || .6,
    ease: 'power2.out',
    stagger: options.stagger || .05,
    clearProps: 'transform,opacity'
  });
}

function scrollToEl(el, options = {}) {
  if (!el) return;

  const rect = el.getBoundingClientRect();
  const alreadyVisible = rect.top < window.innerHeight * .72 && rect.bottom > 0;
  if (options.onlyIfOutOfView !== false && alreadyVisible) return;

  const top = Math.max(0, window.scrollY + rect.top - 92);
  if (window.__lenis) window.__lenis.scrollTo(top, { duration: 1 });
  else window.scrollTo({ top, behavior: 'smooth' });
}

// ============================================================================
// Toasts
// ============================================================================
function showToast(message, type = 'info') {
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.textContent = message;
  toastContainer.appendChild(toast);

  setTimeout(() => toast.classList.add('show'), 10);

  setTimeout(() => {
    toast.classList.remove('show');
    setTimeout(() => toast.remove(), 320);
  }, 3200);
}
