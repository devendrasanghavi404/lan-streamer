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
