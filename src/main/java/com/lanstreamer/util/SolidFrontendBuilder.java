package com.lanstreamer.util;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.logging.Logger;

public class SolidFrontendBuilder {
    private static final Logger LOGGER = Logger.getLogger(SolidFrontendBuilder.class.getName());

    public static void main(String[] args) throws Exception {
        String html = """
                {-!DOCTYPE html-}
                {-html lang="en"-}
                {-head-}
                    {-meta charset="UTF-8"-}
                    {-meta name="viewport" content="width=device-width, initial-scale=1.0"-}
                    {-title-}LAN Streamer{-/title-}
                    {-script src="https://cdn.tailwindcss.com"-}{-/script-}
                    {-link rel="stylesheet" href="/css/styles.css"-}
                {-/head-}
                {-body class="bg-gray-900 text-gray-100 font-sans min-h-screen"-}
                    {-div id="app" class="container mx-auto max-w-4xl p-4"-}
                        {-!-- LOGIN VIEW ---}
                        {-div id="login-view" class="flex flex-col items-center justify-center mt-20"-}
                            {-h1 class="text-4xl font-extrabold mb-8 text-blue-400"-}LAN Streamer{-/h1-}
                            {-div class="bg-gray-800 p-8 rounded-xl shadow-2xl w-full max-w-sm"-}
                                {-input type="password" id="pin-input" placeholder="PIN" class="w-full p-4 rounded-lg bg-gray-700 text-white mb-4 text-center text-3xl tracking-[0.5em]"-}
                                {-button id="login-btn" class="w-full bg-blue-600 hover:bg-blue-500 transition px-3 py-3 rounded-lg font-bold"-}Unlock{-/button-}
                                {-p id="login-err" class="text-red-400 mt-4 hidden text-center font-bold"-}{-/p-}
                            {-/div-}
                        {-/div-}

                        {-!-- DASHBOARD VIEW ---}
                        {-div id="dash-view" class="hidden"-}
                            {-nav class="flex justify-between items-center mb-4 bg-gray-800 p-4 rounded-lg"-}
                                {-h2 class="text-xl font-bold text-blue-400"-}Media Hub{-/h2-}
                                {-div-}
                                    {-input type="file" id="file-upload" class="hidden"-}
                                    {-button id="upload-btn" class="bg-green-600 hover:bg-green-500 px-4 py-2 rounded font-bold mr-2"-}Upload{-/button-}
                                    {-button id="logout-btn" class="bg-red-600 hover:bg-red-500 px-4 py-2 rounded font-bold"-}Lock{-/button-}
                                {-/div-}
                            {-/nav-}
                            {-div class="bg-gray-800 p-4 rounded-lg min-h-[50vh]"-}
                                {-div id="path-nav" class="mb-4 text-sm text-gray-400 font-mono font-bold"-}{-/div-}
                                {-ul id="file-list" class="divide-y divide-gray-700"-}{-/ul-}
                            {-/div-}
                        {-/div-}

                        {-!-- PLAYER MODAL ---}
                        {-div id="player-modal" class="hidden fixed inset-0 bg-black bg-opacity-95 flex flex-col items-center justify-center p-4 z-50"-}
                            {-button id="close-player-btn" class="absolute top-6 right-6 bg-gray-800 text-white px-6 py-2 rounded-lg font-bold hover:bg-gray-700"-}Close{-/button-}
                            {-video id="vid-player" controls class="max-w-full max-h-full hidden rounded-lg shadow-lg w-full"-}{-/video-}
                            {-audio id="aud-player" controls class="hidden w-full max-w-md"-}{-/audio-}
                        {-/div-}
                    {-/div-}

                    {-!-- Modular Scripts ---}
                    {-script src="/js/api.js"-}{-/script-}
                    {-script src="/js/app.js"-}{-/script-}
                {-/body-}
                {-/html-}
                """.replace("{-", "<").replace("-}", ">");

        String apiJs = """
                /** Single Responsibility: Data Fetching / Backend Communication */
                const ApiService = {
                    checkStatus: async () => await (await fetch('/api/auth/status')).json(),
                    login: async (pin) => await fetch('/api/auth/login', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ pin })
                    }),
                    logout: async () => await fetch('/api/auth/logout', { method: 'POST' }),
                    browseFiles: async (path) => await (await fetch('/api/files/browse?path=' + encodeURIComponent(path))).json(),
                    uploadFile: async (file) => {
                        const fd = new FormData();
                        fd.append("file", file);
                        return await fetch('/api/files/upload', { method: 'POST', body: fd });
                    }
                };
                """;

        String appJs = """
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
                """;

        String css = """
                /* Custom Styles - Kept clean since Tailwind handles utility rendering */
                body {
                    -webkit-font-smoothing: antialiased;
                    -moz-osx-font-smoothing: grayscale;
                }
                """;

        Path staticDir = Path.of("src/main/resources/static");
        Files.createDirectories(staticDir.resolve("css"));
        Files.createDirectories(staticDir.resolve("js"));

        Files.writeString(staticDir.resolve("index.html"), html);
        Files.writeString(staticDir.resolve("css/styles.css"), css);
        Files.writeString(staticDir.resolve("js/api.js"), apiJs);
        Files.writeString(staticDir.resolve("js/app.js"), appJs);

        LOGGER.info("SOLID architecture successfully generated under src/main/resources/static/");
    }
}