export const ADMIN_HTML = `<!DOCTYPE html>
<html lang="ar" dir="rtl" data-theme="dark">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Admin</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Noto+Kufi+Arabic:wght@200;300;400;500;600;700&family=IBM+Plex+Mono:wght@300;400;500&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/style.css">
  <link rel="stylesheet" href="/chat.css">
  <link rel="stylesheet" href="/admin.css">
</head>
<body class="admin-page">

  <div id="guardScreen" class="guard-screen">
    <div class="guard-spinner"></div>
  </div>

  <div id="forbiddenScreen" class="forbidden-screen hidden">
    <div class="forbidden-card">
      <div class="forbidden-icon">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M4.93 4.93l14.14 14.14"/></svg>
      </div>
      <h1>403 Forbidden</h1>
      <p>You don't have permission to access this page.</p>
      <a href="/chat.html" class="btn-primary" style="margin-top:1rem;display:inline-flex;">Back to Chat</a>
    </div>
  </div>

  <div id="adminContent" class="hidden">
    <div class="admin-wrap">

      <header class="admin-header">
        <div class="admin-brand">
          <div class="brand-mark-mini"><span class="dot"></span><span class="dot"></span><span class="dot"></span></div>
          <span>Admin Panel</span>
        </div>
        <div class="admin-header-actions">
          <a href="/chat.html" class="icon-btn" title="Back">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>
          </a>
          <button class="icon-btn" data-theme-toggle title="Theme">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>
          </button>
        </div>
      </header>

      <section class="stats-grid">
        <div class="stat-card"><div class="stat-label">Users</div><div class="stat-value" id="statUsers">0</div></div>
        <div class="stat-card"><div class="stat-label">Messages</div><div class="stat-value" id="statMessages">0</div></div>
        <div class="stat-card"><div class="stat-label">Admins</div><div class="stat-value warn" id="statAdmins">0</div></div>
        <div class="stat-card"><div class="stat-label">Banned</div><div class="stat-value bad" id="statBanned">0</div></div>
        <div class="stat-card"><div class="stat-label">Verified</div><div class="stat-value ok" id="statVerified">0</div></div>
        <div class="stat-card"><div class="stat-label">Deleted</div><div class="stat-value" id="statDeleted">0</div></div>
      </section>

      <div class="admin-controls">
        <button class="btn-primary" id="toggleChatBtn">Close Chat</button>
        <button class="btn-ghost" id="clearDeletedBtn">Clear Deleted</button>
        <button class="btn-ghost" id="refreshBtn">Refresh</button>
      </div>

      <div class="tabs" data-active="users">
        <button class="tab active" data-tab="users">Users</button>
        <button class="tab" data-tab="messages">Messages</button>
        <span class="tab-line"></span>
      </div>

      <section class="tab-panel" id="usersPanel">
        <div class="users-toolbar">
          <input class="field" type="search" id="searchUsers" placeholder="Search name or email..." />
          <select class="field" id="filterUsers">
            <option value="all">All</option>
            <option value="admins">Admins</option>
            <option value="verified">Verified</option>
            <option value="banned">Banned</option>
          </select>
        </div>
        <div class="users-list" id="usersList"></div>
      </section>

      <section class="tab-panel hidden" id="messagesPanel">
        <div class="admin-messages" id="adminMessages"></div>
      </section>

    </div>
  </div>

  <div class="toast" id="toast"></div>

  <script src="/admin.js"></script>
</body>
</html>`;
