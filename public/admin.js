<!DOCTYPE html>
<html lang="ar" dir="rtl" data-theme="dark">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>مجلس — لوحة التحكم</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Noto+Kufi+Arabic:wght@200;300;400;500;600;700&family=IBM+Plex+Mono:wght@300;400;500&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/style.css">
  <link rel="stylesheet" href="/chat.css">
  <link rel="stylesheet" href="/admin.css">
</head>
<body class="admin-page">

  <div class="admin-wrap">

    <header class="admin-header">
      <div class="admin-brand">
        <div class="brand-mark-mini"><span class="dot"></span><span class="dot"></span><span class="dot"></span></div>
        <span>لوحة التحكم</span>
      </div>
      <div class="admin-header-actions">
        <a href="/chat.html" class="icon-btn" title="رجوع للشات">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>
        </a>
        <button class="icon-btn" id="themeToggle" title="الثيم">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>
        </button>
      </div>
    </header>

    <section class="stats-grid" id="statsGrid">
      <div class="stat-card"><div class="stat-label">المستخدمين</div><div class="stat-value" id="statUsers">0</div></div>
      <div class="stat-card"><div class="stat-label">الرسائل</div><div class="stat-value" id="statMessages">0</div></div>
      <div class="stat-card"><div class="stat-label">الأدمنز</div><div class="stat-value" id="statAdmins">0</div></div>
      <div class="stat-card"><div class="stat-label">محظورين</div><div class="stat-value bad" id="statBanned">0</div></div>
      <div class="stat-card"><div class="stat-label">موثقين</div><div class="stat-value ok" id="statVerified">0</div></div>
      <div class="stat-card"><div class="stat-label">محذوفة</div><div class="stat-value" id="statDeleted">0</div></div>
    </section>

    <div class="admin-controls">
      <button class="btn-primary" id="toggleChatBtn">إغلاق الشات</button>
      <button class="btn-ghost" id="clearDeletedBtn">مسح المحذوفة</button>
      <button class="btn-ghost" id="refreshBtn">تحديث</button>
    </div>

    <div class="tabs">
      <button class="tab active" data-tab="users">المستخدمين</button>
      <button class="tab" data-tab="messages">الرسائل</button>
      <span class="tab-line"></span>
    </div>

    <section class="tab-panel" id="usersPanel">
      <div class="users-toolbar">
        <input class="field" type="search" id="searchUsers" placeholder="ابحث باسم أو إيميل..." />
        <select class="field" id="filterUsers">
          <option value="all">الكل</option>
          <option value="admins">الأدمنز</option>
          <option value="verified">الموثقين</option>
          <option value="banned">المحظورين</option>
        </select>
      </div>
      <div class="users-list" id="usersList"></div>
    </section>

    <section class="tab-panel hidden" id="messagesPanel">
      <div class="admin-messages" id="adminMessages"></div>
    </section>

  </div>

  <div class="toast" id="toast"></div>

  <script src="/admin.js"></script>
</body>
</html>
