const express = require('express');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'tap_to_earn_secret_key_2026';

app.use(express.json());

const db = new Database('game.db');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    balance INTEGER DEFAULT 0,
    energy INTEGER DEFAULT 1000,
    max_energy INTEGER DEFAULT 1000,
    last_energy_update INTEGER DEFAULT (strftime('%s', 'now'))
  )
`);

function updateEnergy(user) {
  const now = Math.floor(Date.now() / 1000);
  const elapsed = now - user.last_energy_update;
  const RECOVERY_RATE = 1;
  
  if (elapsed > 0 && user.energy < user.max_energy) {
    const recovered = Math.min(user.max_energy, user.energy + elapsed * RECOVERY_RATE);
    db.prepare(`UPDATE users SET energy = ?, last_energy_update = ? WHERE id = ?`).run(recovered, now, user.id);
    user.energy = recovered;
    user.last_energy_update = now;
  }
  return user;
}

function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  
  if (!token) return res.status(401).json({ message: 'غير مصرح بالدخول' });

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ message: 'الجلسة منتهية أو التوكن غير صالح' });
    req.user = user;
    next();
  });
}

app.post('/api/register', async (req, res) => {
  const { name, email, password } = req.body;
  if (!name || !email || !password) {
    return res.status(400).json({ message: 'جميع الحقول مطلوبة' });
  }

  try {
    const hashedPassword = await bcrypt.hash(password, 10);
    const stmt = db.prepare(`INSERT INTO users (name, email, password) VALUES (?, ?, ?)`);
    const result = stmt.run(name, email.toLowerCase(), hashedPassword);

    const user = { id: result.lastInsertRowid, name, email: email.toLowerCase() };
    const token = jwt.sign(user, JWT_SECRET, { expiresIn: '7d' });

    res.status(201).json({ status: 'success', token, user });
  } catch (err) {
    if (err.message.includes('UNIQUE constraint failed')) {
      return res.status(400).json({ message: 'البريد الإلكتروني مسجل بالفعل' });
    }
    res.status(500).json({ message: 'حدث خطأ في الخادم' });
  }
});

app.post('/api/login', async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ message: 'يرجى إدخال البريد وكلمة المرور' });
  }

  const user = db.prepare(`SELECT * FROM users WHERE email = ?`).get(email.toLowerCase());
  if (!user || !(await bcrypt.compare(password, user.password))) {
    return res.status(400).json({ message: 'البيانات المدخلة غير صحيحة' });
  }

  const token = jwt.sign({ id: user.id, name: user.name, email: user.email }, JWT_SECRET, { expiresIn: '7d' });
  res.json({ status: 'success', token, user: { id: user.id, name: user.name, email: user.email } });
});

app.get('/api/me', authenticateToken, (req, res) => {
  let user = db.prepare(`SELECT id, name, email, balance, energy, max_energy, last_energy_update FROM users WHERE id = ?`).get(req.user.id);
  if (!user) return res.status(404).json({ message: 'المستخدم غير موجود' });
  
  user = updateEnergy(user);
  res.json({ status: 'success', user });
});

app.post('/api/tap', authenticateToken, (req, res) => {
  const count = parseInt(req.body.count) || 1;
  let user = db.prepare(`SELECT * FROM users WHERE id = ?`).get(req.user.id);
  if (!user) return res.status(404).json({ message: 'المستخدم غير موجود' });

  user = updateEnergy(user);

  if (user.energy < count) {
    return res.status(400).json({ message: 'لا توجد طاقة كافية', energy: user.energy });
  }

  const newBalance = user.balance + count;
  const newEnergy = user.energy - count;

  db.prepare(`UPDATE users SET balance = ?, energy = ? WHERE id = ?`).run(newBalance, newEnergy, user.id);

  res.json({
    status: 'success',
    balance: newBalance,
    energy: newEnergy,
    max_energy: user.max_energy
  });
});

app.get('*', (req, res) => {
  res.send(`
<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <title>Crypto Coin - Tap to Earn</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <style>
    body { user-select: none; -webkit-user-select: none; }
    .tap-btn { touch-action: manipulation; }
    .tap-pop { animation: float-up 0.8s ease-out forwards; }
    @keyframes float-up {
      0% { opacity: 1; transform: translateY(0) scale(1); }
      100% { opacity: 0; transform: translateY(-80px) scale(1.4); }
    }
  </style>
</head>
<body class="bg-slate-950 text-white font-sans flex flex-col justify-center items-center min-h-screen">

  <div id="app" class="w-full max-w-md min-h-screen flex flex-col justify-between p-4 relative overflow-hidden bg-slate-900 border-x border-slate-800 shadow-2xl">
    
    <div id="auth-section" class="my-auto">
      <div class="text-center mb-8">
        <h1 class="text-4xl font-extrabold text-amber-400 mb-2">Tap 2 Earn 🪙</h1>
        <p class="text-slate-400 text-sm" id="auth-subtitle">سجل دخولك وابدأ جمع العملات</p>
      </div>

      <div id="auth-error" class="hidden bg-red-500/20 border border-red-500 text-red-300 px-4 py-2 rounded-lg mb-4 text-sm text-center"></div>

      <form id="auth-form" class="space-y-4">
        <div id="name-container" class="hidden">
          <label class="block text-xs text-slate-400 mb-1">اسم اللاعب</label>
          <input type="text" id="auth-name" class="w-full px-4 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-white focus:outline-none focus:border-amber-500 text-sm" placeholder="أدخل اسمك">
        </div>

        <div>
          <label class="block text-xs text-slate-400 mb-1">البريد الإلكتروني</label>
          <input type="email" id="auth-email" required class="w-full px-4 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-white focus:outline-none focus:border-amber-500 text-sm" placeholder="name@example.com">
        </div>

        <div>
          <label class="block text-xs text-slate-400 mb-1">كلمة المرور</label>
          <input type="password" id="auth-password" required class="w-full px-4 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-white focus:outline-none focus:border-amber-500 text-sm" placeholder="••••••••">
        </div>

        <button type="submit" id="auth-submit-btn" class="w-full py-3 bg-amber-500 hover:bg-amber-400 font-bold rounded-xl text-slate-950 transition duration-200 shadow-lg cursor-pointer">
          دخول
        </button>
      </form>

      <div class="text-center mt-6">
        <button id="toggle-auth-btn" class="text-xs text-amber-400 hover:underline cursor-pointer">
          ليس لديك حساب؟ إنشاء حساب جديد
        </button>
      </div>
    </div>

    <div id="game-section" class="hidden flex-col justify-between h-full flex-1">
      <div class="flex justify-between items-center py-3 border-b border-slate-800">
        <div>
          <h2 id="player-name" class="font-bold text-amber-400 text-base"></h2>
          <span id="player-email" class="text-xs text-slate-500 block"></span>
        </div>
        <button id="logout-btn" class="px-3 py-1.5 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 rounded-lg text-xs font-semibold cursor-pointer">
          خروج
        </button>
      </div>

      <div class="flex flex-col items-center my-6">
        <span class="text-slate-400 text-xs mb-1 uppercase tracking-widest">إجمالي الرصيد</span>
        <div class="flex items-center gap-2">
          <span id="balance-display" class="text-5xl font-black text-amber-400 tracking-tight">0</span>
          <span class="text-2xl">🪙</span>
        </div>
      </div>

      <div class="relative flex items-center justify-center my-auto">
        <button id="tap-btn" class="tap-btn w-64 h-64 rounded-full bg-gradient-to-b from-amber-400 via-amber-500 to-amber-600 p-2 shadow-[0_0_50px_rgba(245,158,11,0.25)] active:scale-95 transition-transform duration-75 cursor-pointer outline-none">
          <div class="w-full h-full rounded-full bg-slate-900 flex items-center justify-center text-8xl border-4 border-amber-400/40">
            💰
          </div>
        </button>
      </div>

      <div class="bg-slate-950 p-4 rounded-2xl border border-slate-800/80 mb-2">
        <div class="flex justify-between text-xs mb-2 font-bold">
          <span class="text-amber-400 flex items-center gap-1">⚡ الطاقة</span>
          <span id="energy-text" class="text-slate-300">1000 / 1000</span>
        </div>
        <div class="w-full bg-slate-800 h-3 rounded-full overflow-hidden p-0.5">
          <div id="energy-bar" class="bg-gradient-to-r from-amber-500 to-amber-300 h-full rounded-full transition-all duration-150" style="width: 100%;"></div>
        </div>
      </div>
    </div>

  </div>

  <script>
    let isRegisterMode = false;
    let token = localStorage.getItem('token');
    let user = null;

    const authSection = document.getElementById('auth-section');
    const gameSection = document.getElementById('game-section');
    const authForm = document.getElementById('auth-form');
    const authError = document.getElementById('auth-error');
    const nameContainer = document.getElementById('name-container');
    const toggleAuthBtn = document.getElementById('toggle-auth-btn');
    const authSubmitBtn = document.getElementById('auth-submit-btn');
    const authSubtitle = document.getElementById('auth-subtitle');

    const playerName = document.getElementById('player-name');
    const playerEmail = document.getElementById('player-email');
    const balanceDisplay = document.getElementById('balance-display');
    const energyText = document.getElementById('energy-text');
    const energyBar = document.getElementById('energy-bar');
    const tapBtn = document.getElementById('tap-btn');
    const logoutBtn = document.getElementById('logout-btn');

    toggleAuthBtn.addEventListener('click', () => {
      isRegisterMode = !isRegisterMode;
      authError.classList.add('hidden');
      if (isRegisterMode) {
        nameContainer.classList.remove('hidden');
        authSubmitBtn.textContent = 'إنشاء الحساب';
        authSubtitle.textContent = 'أنشئ حسابك الجديد وابدأ التعدين';
        toggleAuthBtn.textContent = 'لديك حساب بالفعل؟ تسجيل الدخول';
      } else {
        nameContainer.classList.add('hidden');
        authSubmitBtn.textContent = 'دخول';
        authSubtitle.textContent = 'سجل دخولك وابدأ جمع العملات';
        toggleAuthBtn.textContent = 'ليس لديك حساب؟ إنشاء حساب جديد';
      }
    });

    authForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      authError.classList.add('hidden');
      const email = document.getElementById('auth-email').value;
      const password = document.getElementById('auth-password').value;
      const name = document.getElementById('auth-name').value;

      const endpoint = isRegisterMode ? '/api/register' : '/api/login';
      const payload = isRegisterMode ? { name, email, password } : { email, password };

      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await res.json();

        if (!res.ok) throw new Error(data.message || 'حدث خطأ ما');

        token = data.token;
        localStorage.setItem('token', token);
        initGame();
      } catch (err) {
        authError.textContent = err.message;
        authError.classList.remove('hidden');
      }
    });

    async function initGame() {
      if (!token) {
        authSection.classList.remove('hidden');
        gameSection.classList.add('hidden');
        return;
      }

      try {
        const res = await fetch('/api/me', {
          headers: { 'Authorization': 'Bearer ' + token }
        });
        const data = await res.json();

        if (!res.ok) throw new Error();

        user = data.user;
        updateUI();
        authSection.classList.add('hidden');
        gameSection.classList.remove('hidden');
        gameSection.classList.add('flex');
      } catch {
        logout();
      }
    }

    function updateUI() {
      if (!user) return;
      playerName.textContent = user.name;
      playerEmail.textContent = user.email;
      balanceDisplay.textContent = Number(user.balance).toLocaleString();
      energyText.textContent = \`\${user.energy} / \${user.max_energy}\`;
      const percentage = (user.energy / user.max_energy) * 100;
      energyBar.style.width = \`\${percentage}%\`;
    }

    tapBtn.addEventListener('click', async (e) => {
      if (!user || user.energy <= 0) return;

      user.balance += 1;
      user.energy -= 1;
      updateUI();
      showPopNumber(e);

      try {
        const res = await fetch('/api/tap', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + token
          },
          body: JSON.stringify({ count: 1 })
        });
        const data = await res.json();
        if (res.ok) {
          user.balance = data.balance;
          user.energy = data.energy;
          updateUI();
        }
      } catch (err) {
        console.error('Tap failed', err);
      }
    });

    function showPopNumber(e) {
      const pop = document.createElement('div');
      pop.className = 'tap-pop absolute font-black text-3xl text-amber-300 pointer-events-none z-50';
      pop.textContent = '+1';
      
      const rect = tapBtn.getBoundingClientRect();
      const x = e.clientX ? e.clientX - rect.left : rect.width / 2;
      const y = e.clientY ? e.clientY - rect.top : rect.height / 2;
      
      pop.style.left = \`\${x}px\`;
      pop.style.top = \`\${y}px\`;
      
      tapBtn.parentElement.appendChild(pop);
      setTimeout(() => pop.remove(), 800);
    }

    setInterval(() => {
      if (user && user.energy < user.max_energy) {
        user.energy = Math.min(user.max_energy, user.energy + 1);
        updateUI();
      }
    }, 1000);

    function logout() {
      token = null;
      user = null;
      localStorage.removeItem('token');
      authSection.classList.remove('hidden');
      gameSection.classList.add('hidden');
      gameSection.classList.remove('flex');
    }

    logoutBtn.addEventListener('click', logout);

    initGame();
  </script>
</body>
</html>
  `);
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
