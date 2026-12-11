// =====================================================
// 0. INISIALISASI KONEKSI SUPABASE
// =====================================================
const SUPABASE_URL = 'https://sibuvovnlobrpnbgtpfr.supabase.co';
const SUPABASE_KEY = 'sb_publishable_m3g6_NQO6wudWot688JPbA_K6sClLP1';
const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

// =====================================================
// ADMINISTRASI KASUS SISWA
// JAVASCRIPT FRONTEND (TERHUBUNG KE SUPABASE)
// =====================================================


// =====================================================
// 1. STATE APLIKASI
// =====================================================

const state = {
  token: null,
  user: null,
  students: [],
  cases: [],
  studentIndex: new Map(),
  loginLoading: false,
  caseSaving: false,
  userSaving: false,
  usersLoaded: false
};

const $ = id => document.getElementById(id);

function on(id, event, handler) {
  const element = $(id);
  if (element) element.addEventListener(event, handler);
}


// =====================================================
// 2. FUNGSI BANTUAN & ADAPTOR SUPABASE
// =====================================================

async function call(name, ...args) {
  switch (name) {
    // 1. LOGIN PENGGUNA
    case 'login': {
      const [usernameInput, passwordInput] = args;
      const cleanUser = normalizeUsername(usernameInput);

      const { data: users, error } = await db
        .from('users')
        .select('*');

      if (error) throw new Error('Gagal terhubung ke database pengguna: ' + error.message);

      const matched = (users || []).find(
        u => normalizeUsername(u.username) === cleanUser && String(u.password) === String(passwordInput)
      );

      if (!matched) {
        throw new Error('Username atau password salah.');
      }

      if (!isActive(matched.aktif)) {
        throw new Error('Akun Anda sedang dinonaktifkan. Hubungi Administrator.');
      }

      return {
        token: 'sb-session-' + Date.now(),
        username: matched.username,
        role: String(matched.role || 'USER').toUpperCase()
      };
    }

    // 2. AMBIL DATA SISWA
    case 'getStudents': {
      const { data, error } = await db
        .from('students')
        .select('*')
        .order('nama', { ascending: true });

      if (error) throw new Error('Gagal memuat data siswa: ' + error.message);
      return data || [];
    }

    // 3. AMBIL DATA DASHBOARD
    case 'getDashboard': {
      const [kasusRes, siswaRes] = await Promise.all([
        db.from('cases').select('tanggal, kategori'),
        db.from('students').select('nis', { count: 'exact', head: true })
      ]);

      if (kasusRes.error) throw new Error(kasusRes.error.message);

      const allCases = kasusRes.data || [];
      const currentMonthPrefix = new Date().toISOString().slice(0, 7); // Format: YYYY-MM

      let thisMonthCount = 0;
      const catMap = {};

      allCases.forEach(c => {
        if (String(c.tanggal || '').startsWith(currentMonthPrefix)) {
          thisMonthCount++;
        }
        const cat = c.kategori || 'Lainnya';
        catMap[cat] = (catMap[cat] || 0) + 1;
      });

      const categories = Object.entries(catMap)
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count);

      return {
        total: allCases.length,
        students: siswaRes.count || 0,
        thisMonth: thisMonthCount,
        categories
      };
    }

    // 4. DAFTAR & FILTER KASUS
    case 'listCases': {
      const [, filters = {}] = args;
      let query = db
        .from('cases')
        .select('*')
        .order('tanggal', { ascending: false });

      if (filters.category) {
        query = query.eq('kategori', filters.category);
      }
      if (filters.from) {
        query = query.gte('tanggal', filters.from);
      }
      if (filters.to) {
        query = query.lte('tanggal', filters.to);
      }

      const { data, error } = await query;
      if (error) throw new Error('Gagal memuat data kasus: ' + error.message);

      let rows = data || [];

      if (filters.q) {
        const q = String(filters.q).trim().toLowerCase();
        rows = rows.filter(item =>
          [item.nama, item.nis, item.kelas, item.wali, item.kategori]
            .join(' ')
            .toLowerCase()
            .includes(q)
        );
      }

      return rows.map(r => ({
        ...r,
        dibuatOleh: r.dibuatOleh || r.dibuat_oleh || '-',
        waktuInput: r.waktuInput || r.waktu_input || ''
      }));
    }

    // 5. SIMPAN (TAMBAH / EDIT) KASUS
    case 'saveCase': {
      const [, payload] = args;
      const student = state.studentIndex.get(String(payload.nis));

      const record = {
        tanggal: payload.tanggal,
        nis: payload.nis,
        nama: student?.nama || '',
        kelas: student?.kelas || '',
        kategori: payload.kategori,
        wali: payload.wali,
        pihak: payload.pihak,
        kronologi: payload.kronologi,
        tindakan: payload.tindakan,
        resolusi: payload.resolusi,
        keterangan: payload.keterangan
      };

      if (payload.id) {
        const { error } = await db
          .from('cases')
          .update(record)
          .eq('id', payload.id);

        if (error) throw new Error('Gagal memperbarui kasus: ' + error.message);
      } else {
        record.dibuat_oleh = state.user?.username || 'Sistem';
        const { error } = await db
          .from('cases')
          .insert([record]);

        if (error) throw new Error('Gagal menambah kasus: ' + error.message);
      }
      return true;
    }

    // 6. HAPUS KASUS
    case 'deleteCase': {
      const [, id] = args;
      const { error } = await db
        .from('cases')
        .delete()
        .eq('id', id);

      if (error) throw new Error('Gagal menghapus kasus: ' + error.message);
      return true;
    }

    // 7. DAFTAR PENGGUNA
    case 'listUsers': {
      const { data, error } = await db
        .from('users')
        .select('username, role, aktif, dibuat')
        .order('username', { ascending: true });

      if (error) throw new Error('Gagal memuat daftar pengguna: ' + error.message);
      return data || [];
    }

    // 8. BUAT PENGGUNA BARU
    case 'createUser': {
      const [, username, password, role] = args;
      const cleanNew = normalizeUsername(username);

      const { data: existing } = await db.from('users').select('username');
      if ((existing || []).some(u => normalizeUsername(u.username) === cleanNew)) {
        throw new Error('Username sudah terdaftar.');
      }

      const today = new Date().toISOString().slice(0, 10);
      const { error } = await db
        .from('users')
        .insert([{
          username: username,
          password: password,
          role: role,
          aktif: true,
          dibuat: today
        }]);

      if (error) throw new Error('Gagal membuat akun: ' + error.message);
      return true;
    }

    // 9. AKTIFKAN / NONAKTIFKAN PENGGUNA
    case 'setUserActive': {
      const [, username, active] = args;
      const { error } = await db
        .from('users')
        .update({ aktif: active })
        .eq('username', username);

      if (error) throw new Error('Gagal mengubah status akun: ' + error.message);
      return true;
    }

    // 10. GANTI PASSWORD
    case 'changePassword': {
      const [, oldPwd, newPwd] = args;
      const username = state.user?.username;

      const { data: user, error: fetchErr } = await db
        .from('users')
        .select('password')
        .eq('username', username)
        .single();

      if (fetchErr || !user) {
        throw new Error('Akun tidak ditemukan.');
      }
      if (String(user.password) !== String(oldPwd)) {
        throw new Error('Password lama tidak sesuai.');
      }

      const { error: updateErr } = await db
        .from('users')
        .update({ password: newPwd })
        .eq('username', username);

      if (updateErr) throw new Error('Gagal memperbarui password: ' + updateErr.message);
      return 'Password berhasil diperbarui.';
    }

    // 11. LOGOUT
    case 'logout': {
      return true;
    }

    // 12. CETAK PDF (MEMBUKA DIALOG PRINT BROWSER)
    case 'exportCasesPdf': {
      window.print();
      throw new Error('Gunakan dialog cetak browser (Save as PDF) untuk menyimpan rekap.');
    }

    case 'exportSingleCasePdf': {
      const [, id] = args;
      const item = state.cases.find(c => String(c.id) === String(id));
      if (!item) throw new Error('Data kasus tidak ditemukan.');

      const printWin = window.open('', '_blank', 'width=800,height=900');
      printWin.document.write(`
        <!DOCTYPE html>
        <html lang="id">
        <head>
          <meta charset="UTF-8">
          <title>Laporan Kasus - ${esc(item.nama)}</title>
          <style>
            body { font-family: Arial, sans-serif; padding: 32px; color: #111; line-height: 1.5; }
            h2 { margin-bottom: 4px; text-align: center; }
            p.sub { text-align: center; margin-top: 0; color: #555; border-bottom: 2px solid #123d32; padding-bottom: 12px; }
            table { width: 100%; border-collapse: collapse; margin-top: 16px; }
            td { padding: 8px 10px; border: 1px solid #ccc; vertical-align: top; }
            td.lbl { width: 30%; font-weight: bold; background: #f5f7f6; }
          </style>
        </head>
        <body>
          <h2>LAPORAN PENANGANAN KASUS SISWA</h2>
          <p class="sub">KESISWAAN SMAN 4 TASIKMALAYA</p>
          <table>
            <tr><td class="lbl">Tanggal Kejadian</td><td>${esc(item.tanggal)}</td></tr>
            <tr><td class="lbl">Nama Siswa</td><td>${esc(item.nama)}</td></tr>
            <tr><td class="lbl">NIS / Kelas</td><td>${esc(item.nis)} / ${esc(item.kelas)}</td></tr>
            <tr><td class="lbl">Kategori Kasus</td><td>${esc(item.kategori)}</td></tr>
            <tr><td class="lbl">Wali Kelas</td><td>${esc(item.wali || '-')}</td></tr>
            <tr><td class="lbl">Pihak Terlibat</td><td>${esc(item.pihak || '-')}</td></tr>
            <tr><td class="lbl">Kronologi Kejadian</td><td>${esc(item.kronologi || '-')}</td></tr>
            <tr><td class="lbl">Tindakan Diambil</td><td>${esc(item.tindakan || '-')}</td></tr>
            <tr><td class="lbl">Resolusi / Hasil</td><td>${esc(item.resolusi || '-')}</td></tr>
            <tr><td class="lbl">Keterangan</td><td>${esc(item.keterangan || '-')}</td></tr>
            <tr><td class="lbl">Dicatat Oleh</td><td>${esc(item.dibuatOleh || '-')}</td></tr>
          </table>
          <script>window.onload = function() { window.print(); };<\/script>
        </body>
        </html>
      `);
      printWin.document.close();
      return { silent: true };
    }

    default:
      throw new Error(`Fungsi "${name}" tidak dikenali.`);
  }
}


function toast(message) {
  const element = $('toast');
  if (!element) return;

  element.textContent = message;
  element.classList.add('show');

  clearTimeout(toast.timer);

  toast.timer = setTimeout(() => {
    element.classList.remove('show');
  }, 2800);
}


function err(error) {
  toast(error?.message || String(error));
}


function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character]);
}


function roleLabel(role) {
  return String(role || '').toUpperCase() === 'ADMIN'
    ? 'Administrator'
    : 'Guru BK';
}


function isActive(value) {
  return (
    value === true ||
    String(value).toUpperCase() === 'TRUE' ||
    String(value) === '1'
  );
}


function normalizeUsername(value) {
  return String(value ?? '')
    .normalize('NFC')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}


function validUsername(value) {
  const username = normalizeUsername(value);

  return /^[\p{L}\p{N}][\p{L}\p{N} .,'’()&_-]{2,39}$/u
    .test(username);
}


function validNewPassword(value) {
  return (
    typeof value === 'string' &&
    value.length >= 8 &&
    value.length <= 128
  );
}


function setButtonLoading(button, loading, text) {
  if (!button) return;

  if (loading) {
    if (button.dataset.originalText === undefined) {
      button.dataset.originalText = button.textContent;
    }

    button.disabled = true;
    button.classList.add('loading');
    button.setAttribute('aria-busy', 'true');

    if (text) button.textContent = text;

  } else {
    button.disabled = false;
    button.classList.remove('loading');
    button.removeAttribute('aria-busy');

    if (button.dataset.originalText !== undefined) {
      button.textContent = button.dataset.originalText;
      delete button.dataset.originalText;
    }
  }
}


// =====================================================
// 3. TOMBOL TAMPIL / SEMBUNYIKAN PASSWORD
// =====================================================

on('togglePassword', 'click', () => {
  const passwordInput = $('password');
  const toggle = $('togglePassword');

  if (!passwordInput || !toggle) return;

  const visible = passwordInput.type === 'password';

  passwordInput.type = visible ? 'text' : 'password';

  const eyeIcon = $('eyeIcon');

  if (eyeIcon) {
    eyeIcon.innerHTML = visible
      ? '<path d="M3 3l18 18M10.6 10.6a2 2 0 002.8 2.8"/><path d="M9.9 5.2A10.8 10.8 0 0112 5c5 0 9 7 9 7a15.5 15.5 0 01-4 4.5M6.2 6.2C3.7 7.8 2 12 2 12s4 7 10 7a9.8 9.8 0 004.2-.9"/>'
      : '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>';
  }

  toggle.setAttribute(
    'aria-label',
    visible ? 'Sembunyikan password' : 'Tampilkan password'
  );
});


// =====================================================
// 4. LOGIN
// =====================================================

on('loginForm', 'submit', async event => {
  event.preventDefault();

  if (state.loginLoading) return;

  const username = $('username')?.value.trim() || '';
  const password = $('password')?.value || '';
  const loginBtn = $('loginForm')
    ?.querySelector('[type="submit"]');
  const loginError = $('loginError');

  if (loginError) loginError.textContent = '';

  if (!username || !password) {
    if (loginError) {
      loginError.textContent =
        'Username dan password wajib diisi.';
    }
    return;
  }

  if (password.length > 128) {
    if (loginError) {
      loginError.textContent =
        'Password tidak boleh lebih dari 128 karakter.';
    }
    return;
  }

  state.loginLoading = true;
  setButtonLoading(loginBtn, true, 'Memproses...');

  try {
    const result = await call('login', username, password);

    if (!result?.token || !result?.username) {
      throw new Error('Respons login tidak valid.');
    }

    state.token = result.token;
    state.user = result;

    if ($('profileName')) {
      $('profileName').textContent = result.username;
    }

    if ($('profileRole')) {
      $('profileRole').textContent = roleLabel(result.role);
    }

    document.querySelectorAll('.admin-only').forEach(element => {
      element.classList.toggle(
        'hidden',
        result.role !== 'ADMIN'
      );
    });

    $('loginView')?.classList.add('hidden');
    $('appView')?.classList.remove('hidden');

    if ($('password')) $('password').value = '';

    showPage('dashboard');

    await initApp();

  } catch (error) {
    if (loginError) {
      loginError.textContent =
        error.message || 'Login gagal. Periksa akun Anda.';
    }

    $('password')?.focus();

  } finally {
    state.loginLoading = false;
    setButtonLoading(loginBtn, false);
  }
});


// =====================================================
// 5. INISIALISASI APLIKASI
// =====================================================

async function initApp() {
  if (!state.token) return;

  try {
    const [students, dashboard, cases] = await Promise.all([
      call('getStudents', state.token),

      call('getDashboard', state.token),

      call('listCases', state.token, {
        q: '',
        category: '',
        from: '',
        to: ''
      })
    ]);

    state.students = Array.isArray(students)
      ? students
      : [];

    state.cases = Array.isArray(cases)
      ? cases
      : [];

    state.studentIndex = new Map();

    state.students.forEach(student => {
      state.studentIndex.set(
        String(student.nis),
        student
      );
    });

    fillStudents();
    renderCases();
    renderDashboard(dashboard);

  } catch (error) {
    err(error);
  }
}


// =====================================================
// 6. DATABASE SISWA
// =====================================================

function fillStudents() {
  const select = $('fStudent');
  if (!select) return;

  select.innerHTML =
    '<option value="">Pilih nama siswa</option>' +
    state.students.map(student => `
      <option value="${esc(student.nis)}">
        ${esc(student.nama)} — ${esc(student.kelas)}
        (${esc(student.nis)})
      </option>
    `).join('');

  if ($('studentCount')) {
    $('studentCount').textContent =
      state.students.length.toLocaleString('id-ID') +
      ' siswa';
  }

  renderStudents();
}


// =====================================================
// 7. PENCARIAN DATA SISWA
// =====================================================

function renderStudents() {
  const table = $('studentTable');
  if (!table) return;

  const q = ($('studentSearch')?.value || '')
    .trim()
    .toLowerCase();

  const rows = state.students.filter(student => {
    const data = [
      student.nis,
      student.nama,
      student.kelas
    ].join(' ').toLowerCase();

    return data.includes(q);
  });

  table.innerHTML = rows.slice(0, 500)
    .map((student, index) => `
      <tr>
        <td>${index + 1}</td>
        <td>${esc(student.nis)}</td>
        <td class="student-name">${esc(student.nama)}</td>
        <td>${esc(student.kelas)}</td>
      </tr>
    `).join('') || `
      <tr>
        <td colspan="4" class="empty">
          Data tidak ditemukan.
        </td>
      </tr>
    `;
}

on('studentSearch', 'input', renderStudents);


// =====================================================
// 8. AUTOCOMPLETE PENCARIAN SISWA
// =====================================================

function searchStudentLookup() {
  const input = $('studentLookup');
  const results = $('studentResults');

  if (!input || !results) return;

  const q = input.value.trim().toLowerCase();

  if ($('fStudent')) $('fStudent').value = '';
  if ($('fNis')) $('fNis').value = '';
  if ($('fKelas')) $('fKelas').value = '';

  if (!q) {
    results.innerHTML = '';
    results.classList.add('hidden');
    return;
  }

  const matches = state.students.filter(student => {
    const data = [
      student.nama,
      student.nis,
      student.kelas
    ].join(' ').toLowerCase();

    return data.includes(q);
  }).slice(0, 20);

  if (!matches.length) {
    results.innerHTML = `
      <div class="student-result-empty">
        Siswa tidak ditemukan.
      </div>
    `;

    results.classList.remove('hidden');
    return;
  }

  results.innerHTML = matches.map((student, index) => `
    <div class="student-result-item" data-index="${index}">
      <strong>${esc(student.nama)}</strong>
      <small>
        NIS: ${esc(student.nis)} |
        Kelas: ${esc(student.kelas)}
      </small>
    </div>
  `).join('');

  results.classList.remove('hidden');

  results.querySelectorAll('.student-result-item')
    .forEach((item, index) => {
      item.addEventListener('click', () => {
        selectStudent(matches[index]);
      });
    });
}


function selectStudent(student) {
  if ($('fStudent')) $('fStudent').value = student.nis;
  if ($('fNis')) $('fNis').value = student.nis;
  if ($('fKelas')) $('fKelas').value = student.kelas;

  if ($('studentLookup')) {
    $('studentLookup').value = student.nama;
  }

  $('studentResults')?.classList.add('hidden');
}


on('studentLookup', 'input', searchStudentLookup);


document.addEventListener('click', event => {
  const results = $('studentResults');
  if (!results) return;

  if (
    !event.target.closest('#studentLookup') &&
    !event.target.closest('#studentResults')
  ) {
    results.classList.add('hidden');
  }
});


on('fStudent', 'change', () => {
  const student = state.studentIndex.get(
    String($('fStudent')?.value || '')
  );

  if ($('fNis')) $('fNis').value = student?.nis || '';
  if ($('fKelas')) $('fKelas').value = student?.kelas || '';
});


// =====================================================
// 9. NAVIGASI HALAMAN
// =====================================================

document.querySelectorAll('.nav-item[data-page]')
  .forEach(button => {
    button.addEventListener('click', () => {
      showPage(button.dataset.page);
    });
  });


document.querySelectorAll('[data-goto]')
  .forEach(button => {
    button.addEventListener('click', () => {
      showPage(button.dataset.goto);
    });
  });


function showPage(page) {
  const target = $(page + 'Page');
  if (!target) return;

  if (page === 'users' && state.user?.role !== 'ADMIN') {
    toast('Anda tidak memiliki akses ke halaman pengguna.');
    return;
  }

  document.querySelectorAll('.page').forEach(element => {
    element.classList.add('hidden');
  });

  target.classList.remove('hidden');

  document.querySelectorAll('.nav-item[data-page]')
    .forEach(element => {
      element.classList.toggle(
        'active',
        element.dataset.page === page
      );
    });

  if ($('pageTitle')) {
    $('pageTitle').textContent = ({
      dashboard: 'Dashboard',
      cases: 'Data Kasus',
      students: 'Data Siswa',
      users: 'Pengguna'
    })[page] || 'Aplikasi';
  }

  $('sidebar')?.classList.remove('open');

  if (page === 'users' && !state.usersLoaded) {
    loadUsers();
  }
}


// =====================================================
// 10. DASHBOARD
// =====================================================

async function loadDashboard() {
  if (!state.token) return;

  try {
    const dashboard = await call(
      'getDashboard',
      state.token
    );

    renderDashboard(dashboard);

  } catch (error) {
    err(error);
  }
}


function renderDashboard(data) {
  data = data || {};

  if ($('statCases')) {
    $('statCases').textContent =
      Number(data.total || 0).toLocaleString('id-ID');
  }

  if ($('statStudents')) {
    $('statStudents').textContent =
      Number(data.students || 0).toLocaleString('id-ID');
  }

  if ($('statMonth')) {
    $('statMonth').textContent =
      Number(data.thisMonth || 0).toLocaleString('id-ID');
  }

  const chart = $('categoryChart');
  if (!chart) return;

  const categories = Array.isArray(data.categories)
    ? data.categories
    : [];

  const max = Math.max(
    1,
    ...categories.map(item => Number(item.count) || 0)
  );

  chart.innerHTML = categories.length
    ? categories.map(item => {
        const count = Number(item.count) || 0;
        const width = Math.min(100, count / max * 100);

        return `
          <div class="cat-row">
            <span>${esc(item.name)}</span>
            <div class="bar">
              <i style="width:${width}%"></i>
            </div>
            <b>${count}</b>
          </div>
        `;
      }).join('')
    : '<div class="empty">Belum ada data kasus.</div>';
}


// =====================================================
// 11. DATA KASUS
// =====================================================

async function loadCases() {
  if (!state.token) return;

  try {
    const cases = await call(
      'listCases',
      state.token,
      {
        q: $('caseSearch')?.value || '',
        category: $('categoryFilter')?.value || '',
        from: $('dateFrom')?.value || '',
        to: $('dateTo')?.value || ''
      }
    );

    state.cases = Array.isArray(cases)
      ? cases
      : [];

    renderCases();

  } catch (error) {
    err(error);
  }
}


function renderCases() {
  const table = $('caseTable');
  if (!table) return;

  table.innerHTML = state.cases.map(item => `
    <tr>
      <td>${esc(item.tanggal)}</td>
      <td class="student-name">${esc(item.nama)}</td>
      <td>${esc(item.nis)}</td>
      <td>${esc(item.kelas)}</td>
      <td>
        <span class="pill">${esc(item.kategori)}</span>
      </td>
      <td>${esc(item.dibuatOleh)}</td>
      <td>
        <button
          class="action-btn"
          type="button"
          data-action="edit-case"
          data-id="${esc(item.id)}">
          Edit
        </button>

        <button
          class="action-btn"
          type="button"
          data-action="print-case"
          data-id="${esc(item.id)}">
          PDF
        </button>

        ${state.user?.role === 'ADMIN' ? `
          <button
            class="action-btn danger"
            type="button"
            data-action="delete-case"
            data-id="${esc(item.id)}">
            Hapus
          </button>
        ` : ''}
      </td>
    </tr>
  `).join('') || `
    <tr>
      <td colspan="7" class="empty">
        Belum ada data kasus.
      </td>
    </tr>
  `;
}


on('filterBtn', 'click', loadCases);

on('caseSearch', 'keydown', event => {
  if (event.key === 'Enter') {
    event.preventDefault();
    loadCases();
  }
});

on('categoryFilter', 'change', loadCases);
on('dateFrom', 'change', loadCases);
on('dateTo', 'change', loadCases);


// Event delegation tombol edit dan hapus kasus.
on('caseTable', 'click', event => {
  const button = event.target.closest('[data-action]');
  if (!button) return;

  const id = button.dataset.id;

  if (button.dataset.action === 'edit-case') {
    editCase(id);
  }

  if (button.dataset.action === 'delete-case') {
    removeCase(id);
  }
});


// =====================================================
// 12. FORM TAMBAH DAN EDIT KASUS
// =====================================================

function openModal(item) {
  const form = $('caseForm');
  if (!form) return;

  form.reset();

  $('caseId').value = item?.id || '';
  $('caseCreatedBy').value = item?.dibuatOleh || '';
  $('caseCreatedAt').value = item?.waktuInput || '';

  $('modalTitle').textContent =
    item ? 'Edit Kasus' : 'Tambah Kasus';

  const today = new Date();

  const localDate = new Date(
    today.getTime() -
    today.getTimezoneOffset() * 60000
  ).toISOString().slice(0, 10);

  $('fTanggal').value = item?.tanggal || localDate;

  $('fStudent').value = item?.nis || '';
  $('fStudent').dispatchEvent(new Event('change'));

  const selectedStudent = state.studentIndex.get(
    String(item?.nis || '')
  );

  $('studentLookup').value =
    selectedStudent?.nama || '';

  $('studentResults').innerHTML = '';
  $('studentResults').classList.add('hidden');

  $('fKategori').value = item?.kategori || '';
  $('fWali').value = item?.wali || '';
  $('fPihak').value = item?.pihak || '';
  $('fKronologi').value = item?.kronologi || '';
  $('fTindakan').value = item?.tindakan || '';
  $('fResolusi').value = item?.resolusi || '';
  $('fKeterangan').value = item?.keterangan || '';

  $('caseModal').classList.remove('hidden');
}


function closeModal() {
  $('caseModal')?.classList.add('hidden');
}


on('addCaseBtn', 'click', () => openModal());
on('closeModal', 'click', closeModal);
on('cancelModal', 'click', closeModal);


on('caseModal', 'click', event => {
  if (event.target.id === 'caseModal') {
    closeModal();
  }
});


document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    closeModal();
    $('studentResults')?.classList.add('hidden');
  }
});


// =====================================================
// 13. SIMPAN DATA KASUS
// =====================================================

on('caseForm', 'submit', async event => {
  event.preventDefault();

  if (state.caseSaving) return;

  const nis = $('fNis')?.value || '';
  const selectedStudent = state.studentIndex.get(String(nis));

  if (!selectedStudent) {
    toast('Silakan pilih siswa dari hasil pencarian.');
    $('studentLookup')?.focus();
    return;
  }

  const payload = {
    id: $('caseId').value,
    tanggal: $('fTanggal').value,
    nis: nis,
    kategori: $('fKategori').value,
    wali: $('fWali').value,
    pihak: $('fPihak').value,
    kronologi: $('fKronologi').value,
    tindakan: $('fTindakan').value,
    resolusi: $('fResolusi').value,
    keterangan: $('fKeterangan').value
  };

  const submitBtn = $('caseForm')
    .querySelector('[type="submit"]');

  state.caseSaving = true;
  setButtonLoading(submitBtn, true, 'Menyimpan...');

  try {
    await call(
      'saveCase',
      state.token,
      payload
    );

    closeModal();
    toast('Data kasus berhasil disimpan.');

    await Promise.all([
      loadCases(),
      loadDashboard()
    ]);

  } catch (error) {
    err(error);

  } finally {
    state.caseSaving = false;
    setButtonLoading(submitBtn, false);
  }
});


// =====================================================
// 14. EDIT DAN HAPUS KASUS
// =====================================================

function editCase(id) {
  const item = state.cases.find(
    record => String(record.id) === String(id)
  );

  if (item) {
    openModal(item);
  } else {
    toast('Data kasus tidak ditemukan.');
  }
}


async function removeCase(id) {
  if (state.user?.role !== 'ADMIN') {
    toast('Hanya administrator yang dapat menghapus kasus.');
    return;
  }

  if (!confirm('Yakin ingin menghapus catatan kasus ini?')) {
    return;
  }

  try {
    await call(
      'deleteCase',
      state.token,
      id
    );

    toast('Data kasus berhasil dihapus.');

    await Promise.all([
      loadCases(),
      loadDashboard()
    ]);

  } catch (error) {
    err(error);
  }
}


// =====================================================
// 15. MANAJEMEN PENGGUNA
// =====================================================

async function loadUsers() {
  if (state.user?.role !== 'ADMIN') {
    toast('Anda tidak memiliki akses.');
    return;
  }

  try {
    const users = await call(
      'listUsers',
      state.token
    );

    renderUsers(Array.isArray(users) ? users : []);
    state.usersLoaded = true;

  } catch (error) {
    state.usersLoaded = false;
    err(error);
  }
}


function renderUsers(users) {
  const table = $('userTable');
  if (!table) return;

  table.innerHTML = users.map(user => {
    const active = isActive(user.aktif);
    const username = String(user.username || '');

    const protectedUser =
      normalizeUsername(username) === 'admin' ||
      normalizeUsername(username) ===
        normalizeUsername(state.user?.username);

    return `
      <tr>
        <td>${esc(username)}</td>
        <td>${esc(roleLabel(user.role))}</td>
        <td>
          <span class="pill ${
            active ? 'status-active' : 'status-inactive'
          }">
            ${active ? 'Aktif' : 'Nonaktif'}
          </span>
        </td>
        <td>${esc(user.dibuat)}</td>
        <td>
          ${protectedUser ? '—' : `
            <button
              class="action-btn"
              type="button"
              data-action="toggle-user"
              data-username="${esc(username)}"
              data-active="${!active}">
              ${active ? 'Nonaktifkan' : 'Aktifkan'}
            </button>
          `}
        </td>
      </tr>
    `;
  }).join('') || `
    <tr>
      <td colspan="5" class="empty">
        Belum ada pengguna.
      </td>
    </tr>
  `;
}


// Event delegation tombol status pengguna.
on('userTable', 'click', event => {
  const button = event.target.closest(
    '[data-action="toggle-user"]'
  );

  if (!button) return;

  toggleUser(
    button.dataset.username,
    button.dataset.active === 'true'
  );
});


// =====================================================
// 16. MEMBUAT PENGGUNA BARU
// =====================================================

on('createUserBtn', 'click', async event => {
  event.preventDefault();

  if (state.userSaving) return;

  if (state.user?.role !== 'ADMIN') {
    toast('Hanya administrator yang dapat membuat akun.');
    return;
  }

  const btn = $('createUserBtn');

  const username = String(
    $('newUsername')?.value || ''
  )
    .normalize('NFC')
    .trim()
    .replace(/\s+/g, ' ');

  const password = $('newPassword')?.value || '';
  const role = $('newRole')?.value || '';

  if (!validUsername(username)) {
    toast(
      'Username harus 3–40 karakter. Gunakan huruf, angka, spasi, atau tanda baca yang diizinkan.'
    );

    $('newUsername')?.focus();
    return;
  }

  if (!validNewPassword(password)) {
    toast('Password harus 8–128 karakter.');
    $('newPassword')?.focus();
    return;
  }

  if (!['ADMIN', 'USER'].includes(role)) {
    toast('Hak akses tidak valid.');
    return;
  }

  state.userSaving = true;
  setButtonLoading(btn, true, 'Membuat akun...');

  try {
    await call(
      'createUser',
      state.token,
      username,
      password,
      role
    );

    $('newUsername').value = '';
    $('newPassword').value = '';

    toast('Akun berhasil dibuat.');

    state.usersLoaded = false;
    await loadUsers();

  } catch (error) {
    err(error);

  } finally {
    state.userSaving = false;
    setButtonLoading(btn, false);
  }
});


// =====================================================
// 17. AKTIFKAN / NONAKTIFKAN PENGGUNA
// =====================================================

async function toggleUser(username, active) {
  if (state.user?.role !== 'ADMIN') {
    toast(
      'Hanya administrator yang dapat mengubah status akun.'
    );
    return;
  }

  const message = active
    ? `Aktifkan akun "${username}"?`
    : `Nonaktifkan akun "${username}"?`;

  if (!confirm(message)) return;

  try {
    await call(
      'setUserActive',
      state.token,
      username,
      active
    );

    toast('Status akun berhasil diperbarui.');

    state.usersLoaded = false;
    await loadUsers();

  } catch (error) {
    err(error);
  }
}


// =====================================================
// 18. LOGOUT
// =====================================================

on('logoutBtn', 'click', async () => {
  const token = state.token;

  try {
    if (token) {
      await call('logout', token);
    }
  } catch (error) {
    // Tetap keluar meskipun permintaan logout gagal.
  }

  state.token = null;
  state.user = null;
  state.students = [];
  state.cases = [];
  state.studentIndex.clear();
  state.usersLoaded = false;

  // Sembunyikan halaman aplikasi dan tampilkan kembali halaman login
  $('appView')?.classList.add('hidden');
  $('loginView')?.classList.remove('hidden');

  // Sembunyikan menu khusus admin
  document.querySelectorAll('.admin-only').forEach(element => {
    element.classList.add('hidden');
  });

  // Bersihkan form login
  if ($('username')) $('username').value = '';
  if ($('password')) $('password').value = '';
  if ($('loginError')) $('loginError').textContent = '';

  toast('Anda telah keluar dari sistem.');
});


// =====================================================
// 19. MENU RESPONSIF
// =====================================================

on('menuBtn', 'click', () => {
  $('sidebar')?.classList.toggle('open');
});

// =====================================================
// 21. CETAK LAPORAN KASUS KE PDF
// =====================================================

// Cetak Rekap PDF sesuai filter aktif
on('exportPdfBtn', 'click', async () => {
  if (!state.token) return;
  const btn = $('exportPdfBtn');
  setButtonLoading(btn, true, 'Menyiapkan Cetak...');

  try {
    window.print();
  } catch (error) {
    err(error);
  } finally {
    setButtonLoading(btn, false);
  }
});

// Event delegation tombol PDF per baris kasus
on('caseTable', 'click', async event => {
  const button = event.target.closest('[data-action="print-case"]');
  if (!button) return;

  const id = button.dataset.id;
  setButtonLoading(button, true, '...');

  try {
    await call('exportSingleCasePdf', state.token, id);
  } catch (error) {
    err(error);
  } finally {
    setButtonLoading(button, false);
  }
});

// =====================================================
// GANTI PASSWORD & TOMBOL INTIP
// =====================================================

// Handler tombol intip untuk semua kolom password di modal
document.querySelectorAll('[data-toggle-pwd]').forEach(toggle => {
  toggle.addEventListener('click', () => {
    const input = $(toggle.dataset.togglePwd);
    if (!input) return;

    const visible = input.type === 'password';
    input.type = visible ? 'text' : 'password';

    const svg = toggle.querySelector('svg');
    if (svg) {
      svg.innerHTML = visible
        ? '<path d="M3 3l18 18M10.6 10.6a2 2 0 002.8 2.8"/><path d="M9.9 5.2A10.8 10.8 0 0112 5c5 0 9 7 9 7a15.5 15.5 0 01-4 4.5M6.2 6.2C3.7 7.8 2 12 2 12s4 7 10 7a9.8 9.8 0 004.2-.9"/>'
        : '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>';
    }

    toggle.setAttribute(
      'aria-label',
      visible ? 'Sembunyikan password' : 'Tampilkan password'
    );
  });
});

function resetPwdModalState() {
  $('pwdForm')?.reset();
  ['oldPwd', 'newPwd', 'confirmPwd'].forEach(id => {
    const input = $(id);
    if (input) input.type = 'password';
  });
  document.querySelectorAll('[data-toggle-pwd] svg').forEach(svg => {
    svg.innerHTML = '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>';
  });
}

on('openPwdModalBtn', 'click', () => {
  resetPwdModalState();
  $('pwdModal')?.classList.remove('hidden');
});

const closePwdModal = () => {
  $('pwdModal')?.classList.add('hidden');
  resetPwdModalState();
};

on('closePwdModal', 'click', closePwdModal);
on('cancelPwdModal', 'click', closePwdModal);

on('pwdForm', 'submit', async event => {
  event.preventDefault();
  const oldPwd = $('oldPwd')?.value || '';
  const newPwd = $('newPwd')?.value || '';
  const confirmPwd = $('confirmPwd')?.value || '';

  if (!validNewPassword(newPwd)) {
    toast('Password baru harus 8–128 karakter.');
    return;
  }
  if (newPwd !== confirmPwd) {
    toast('Konfirmasi password baru tidak cocok.');
    return;
  }

  const btn = $('pwdForm').querySelector('[type="submit"]');
  setButtonLoading(btn, true, 'Menyimpan...');
  try {
    const msg = await call('changePassword', state.token, oldPwd, newPwd);
    closePwdModal();
    toast(msg || 'Password berhasil diubah.');
  } catch (error) {
    err(error);
  } finally {
    setButtonLoading(btn, false);
  }
});

// =====================================================
// 22. AKHIR JAVASCRIPT
// =====================================================
