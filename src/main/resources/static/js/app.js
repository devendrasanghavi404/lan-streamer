/** Single Responsibility: DOM Manipulation & Event Handling */
let currentPath = "";

document.addEventListener("DOMContentLoaded", () => {
    initApp();
    attachEventListeners();
});

async function initApp() {
    try {
        const data = await ApiService.checkStatus();
        data.authenticated ? showDashboard() : showLogin();
    } catch (e) {
        showLogin();
    }
}

function attachEventListeners() {
    document.getElementById('login-btn').addEventListener('click', handleLogin);
    document.getElementById('pin-input').addEventListener('keypress', (e) => { if (e.key === 'Enter') handleLogin(); });
    document.getElementById('logout-btn').addEventListener('click', handleLogout);
    document.getElementById('upload-btn').addEventListener('click', () => document.getElementById('file-upload').click());
    document.getElementById('file-upload').addEventListener('change', handleUpload);
    document.getElementById('close-player-btn').addEventListener('click', closePlayer);
}

// --- Handlers ---
async function handleLogin() {
    const pin = document.getElementById('pin-input').value;
    const res = await ApiService.login(pin);
    if (res.ok) {
        document.getElementById('pin-input').value = '';
        document.getElementById('login-err').classList.add('hidden');
        showDashboard();
    } else {
        document.getElementById('login-err').innerText = 'Invalid PIN';
        document.getElementById('login-err').classList.remove('hidden');
    }
}

async function handleLogout() {
    await ApiService.logout();
    showLogin();
}

async function handleUpload(event) {
    const file = event.target.files[0];
    if (!file) return;
    try {
        const res = await ApiService.uploadFile(file);
        if (res.ok) {
            alert('File uploaded to Shared/Uploads');
            loadDirectory(currentPath);
        } else {
            alert('Upload failed');
        }
    } catch (e) {
        alert('Network error during upload');
    }
    event.target.value = "";
}

// --- UI Rendering ---
function showLogin() {
    document.getElementById('dash-view').classList.add('hidden');
    document.getElementById('login-view').classList.remove('hidden');
}

function showDashboard() {
    document.getElementById('login-view').classList.add('hidden');
    document.getElementById('dash-view').classList.remove('hidden');
    loadDirectory("");
}

async function loadDirectory(path) {
    currentPath = path;
    document.getElementById('path-nav').innerText = "Location: /" + (path || "Root");
    const files = await ApiService.browseFiles(path);

    const list = document.getElementById('file-list');
    list.innerHTML = "";

    if (path !== "") {
        const up = path.includes('/') ? path.substring(0, path.lastIndexOf('/')) : "";
        const backLi = document.createElement('li');
        backLi.className = "py-3 cursor-pointer text-blue-400 font-bold hover:bg-gray-700 px-2 rounded";
        backLi.innerText = "🔙 Go Back";
        backLi.onclick = () => loadDirectory(up);
        list.appendChild(backLi);
    }

    files.forEach(f => {
        const li = document.createElement('li');
        li.className = "py-4 flex justify-between items-center cursor-pointer hover:bg-gray-700 px-2 rounded transition";
        const icon = f.isDirectory ? '📁' : '🎬';
        li.innerHTML = `${icon}${f.name} ${(f.sizeBytes / 1048576).toFixed(1)} MB`;
        li.onclick = () => f.isDirectory ? loadDirectory(f.relativePath) : playMedia(f.relativePath, f.mimeType);
        list.appendChild(li);
    });
}

function playMedia(path, mimeType) {
    const url = '/api/media/stream?path=' + encodeURIComponent(path);
    const vid = document.getElementById('vid-player');
    const aud = document.getElementById('aud-player');

    vid.classList.add('hidden');
    aud.classList.add('hidden');
    document.getElementById('player-modal').classList.remove('hidden');

    if (mimeType && mimeType.startsWith('audio')) {
        aud.src = url;
        aud.classList.remove('hidden');
        aud.play();
    } else {
        vid.src = url;
        vid.classList.remove('hidden');
        vid.play();
    }
}

function closePlayer() {
    document.getElementById('player-modal').classList.add('hidden');
    const vid = document.getElementById('vid-player');
    const aud = document.getElementById('aud-player');
    vid.pause();
    aud.pause();
    vid.removeAttribute('src');
    aud.removeAttribute('src');
    vid.load();
    aud.load();
}
