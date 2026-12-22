/* HMP Web self-contained app: ONE portable C core, thin Windows (winsock) / POSIX layers.
 * Double-click: serves the HMP folder (next to the program, its parent, or /opt/hmp-web) on 127.0.0.1 and opens the
 * default browser. No folder found: opens the hosted site at once. Same routes as native_glue/launcher/hmp-launcher.py
 * (/__hmp_open/<token>, /__hmp_launcher.js, /__hmp_launcher_ping); /__hmp_dir is not provided.
 * Options: --help --version --no-browser --port N --idle SECONDS --page NAME [FILE]. */
#define HMP_VERSION "1.0.0"
#define HOSTED_URL "https://hyon3000.github.io/hmpweb/"
#define _FILE_OFFSET_BITS 64
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <time.h>
#include <ctype.h>
#include "hmp-deny.h"    /* HMP_DENY: " exe js ... " extensions that are never registered (generated) */
#include "hmp-pin.h"     /* generated from shared/browser-pin.json: PIN_URL PIN_SHA PIN_SIZE (Linux component) */
#include "hmp-page2.h"    /* generated from get-browser.html: HMP_PAGE2[] */
#include "hmp-page.h"    /* generated at build time from file-types.html: HMP_PAGE[], HMP_PAGE_LEN */
#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <shellapi.h>
#include <shlobj.h>
#include <wincrypt.h>
typedef SOCKET sock_t;
#define SEP '\\'
#define NOSIG 0
#define fseek64 _fseeki64
#define ftell64 _ftelli64
static void sock_close(sock_t s) { shutdown(s, SD_SEND); closesocket(s); }
#else
#include <unistd.h>
#include <fcntl.h>
#include <signal.h>
#include <pthread.h>
#include <sys/types.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <netinet/in.h>
#include <arpa/inet.h>
typedef int sock_t;
#define INVALID_SOCKET (-1)
#define SEP '/'
#define NOSIG MSG_NOSIGNAL
#define fseek64 fseeko
#define ftell64 ftello
static void sock_close(sock_t s) { shutdown(s, SHUT_WR); close(s); }
#endif

static char g_root[2048], g_page[256] = "index.html", g_state[2048];
static int g_port = 0, g_idle = 300, g_nobrowser = 0;
static volatile time_t g_last;
static volatile int g_quit;
static time_t g_child_start;   /* when the app window process was started (0 = none tracked) */
#ifdef _WIN32
static HANDLE g_child;
#else
static pid_t g_child;
#endif
#define MAXTOK 16
static struct { char tok[33]; char path[2048]; } g_tok[MAXTOK];
static int g_ntok;
static char g_atok[33];   /* per-run secret for the file-type page */
static int assoc_apply(char **exts, int n);
static int open_app(const char *url);
static int authed(const char *req, const char *query, int is_page);
#ifndef _WIN32
static void getbrowser_start(void);
static void getbrowser_decline(void);
static int getbrowser_json(char *out, size_t n);
#endif
static char g_app_url[4600];
static int parse_exts(char *body, char **out, int max);
static int denied(const char *e);
static int assoc_state(char *out, size_t cap);
static int asked_before(void);
static void mark_asked(void);

/* ---------- platform layer ---------- */
static FILE *fopen_u8(const char *p, const char *mode) {
#ifdef _WIN32
    wchar_t w[2048], m[8]; if (!MultiByteToWideChar(CP_UTF8, 0, p, -1, w, 2048)) return NULL;
    MultiByteToWideChar(CP_UTF8, 0, mode, -1, m, 8); return _wfopen(w, m);
#else
    return fopen(p, mode);
#endif
}
static void message(const char *text) {
#ifdef _WIN32
    wchar_t w[2048]; MultiByteToWideChar(CP_UTF8, 0, text, -1, w, 2048); MessageBoxW(NULL, w, L"HMP", MB_OK | MB_ICONINFORMATION);
#else
    pid_t c = fork();
    if (c == 0) { int n = open("/dev/null", O_WRONLY); if (n >= 0) { dup2(n, 1); dup2(n, 2); } execlp("zenity", "zenity", "--info", "--title=HMP", "--text", text, (char *)0); _exit(127); }
    if (c > 0) { int st; waitpid(c, &st, 0); if (WIFEXITED(st) && WEXITSTATUS(st) == 127) fprintf(stderr, "%s\n", text); }
#endif
}
static int open_url(const char *url) {
    if (g_nobrowser) { printf("%s\n", url); fflush(stdout); return 1; }
#ifdef _WIN32
    wchar_t w[4096]; MultiByteToWideChar(CP_UTF8, 0, url, -1, w, 4096);
    return (INT_PTR)ShellExecuteW(NULL, L"open", w, NULL, NULL, SW_SHOWNORMAL) > 32;
#else
    static const char *cmds[] = { "xdg-open", "gio", "sensible-browser", "firefox", "chromium-browser", "chromium", "google-chrome-stable", "x-www-browser", 0 };
    for (int i = 0; cmds[i]; i++) {
        pid_t c = fork();
        if (c == 0) {
            int n = open("/dev/null", O_RDWR); if (n >= 0) { dup2(n, 0); dup2(n, 1); dup2(n, 2); }
            setsid();
            if (i == 1) execlp("gio", "gio", "open", url, (char *)0); else execlp(cmds[i], cmds[i], url, (char *)0);
            _exit(127);
        }
        if (c < 0) continue;
        int st = 0; for (int t = 0; t < 30; t++) { if (waitpid(c, &st, WNOHANG) == c) break; struct timespec ts = {0, 100000000}; nanosleep(&ts, NULL); }
        if (!WIFEXITED(st) || WEXITSTATUS(st) != 127) return 1;   /* still running, or started fine */
    }
    return 0;
#endif
}
static void fatal_open(const char *why) {
    char m[600]; snprintf(m, sizeof m, "HMP could not open a browser window (%s).\nOpen this address in any browser:\n%s", why, HOSTED_URL);
    message(m);
}
static void exe_dir(char *out, size_t n) {
#ifdef _WIN32
    wchar_t w[2048]; DWORD k = GetModuleFileNameW(NULL, w, 2048); out[0] = 0; if (!k || k >= 2048) return;
    wchar_t *s = wcsrchr(w, L'\\'); if (s) *s = 0; WideCharToMultiByte(CP_UTF8, 0, w, -1, out, (int)n, NULL, NULL);
#else
    ssize_t k = readlink("/proc/self/exe", out, n - 1); if (k <= 0) { out[0] = 0; return; } out[k] = 0;
    char *s = strrchr(out, '/'); if (s) *s = 0;
#endif
}
static void rand_hex(char *out) {   /* 32 hex chars from the OS */
    unsigned char b[16] = {0};
#ifdef _WIN32
    HCRYPTPROV h; if (CryptAcquireContextW(&h, NULL, NULL, PROV_RSA_FULL, CRYPT_VERIFYCONTEXT | CRYPT_SILENT)) { CryptGenRandom(h, 16, b); CryptReleaseContext(h, 0); }
#else
    FILE *f = fopen("/dev/urandom", "rb"); if (f) { if (fread(b, 1, 16, f) != 16) memset(b, 0, 16); fclose(f); }
#endif
    for (int i = 0; i < 16; i++) sprintf(out + 2 * i, "%02x", b[i]);
}
static void state_path(void) {
    g_state[0] = 0;
#ifdef _WIN32
    char *d = getenv("LOCALAPPDATA"); if (!d) return;
    snprintf(g_state, sizeof g_state, "%s\\HMP", d); CreateDirectoryA(g_state, NULL); strcat(g_state, "\\port");
#else
    char *d = getenv("XDG_RUNTIME_DIR"); char b[512];
    if (!d || !*d) { snprintf(b, sizeof b, "/tmp/hmp-%d", (int)getuid()); mkdir(b, 0700); d = b; }
    snprintf(g_state, sizeof g_state, "%s/hmp-web.port", d);
#endif
}

/* ---------- helpers ---------- */
static int sendall(sock_t s, const char *p, size_t n) {
    while (n) { int k = (int)send(s, p, (int)(n > 65536 ? 65536 : n), NOSIG); if (k <= 0) return 0; p += k; n -= (size_t)k; }
    return 1;
}
static const char *mime(const char *p) {
    const char *e = strrchr(p, '.'); if (!e) return "application/octet-stream";
    static const char *t[][2] = { {".html","text/html; charset=utf-8"},{".htm","text/html; charset=utf-8"},{".js","text/javascript"},{".mjs","text/javascript"},{".cjs","text/javascript"},
        {".css","text/css; charset=utf-8"},{".json","application/json"},{".webmanifest","application/manifest+json"},{".wasm","application/wasm"},{".svg","image/svg+xml"},
        {".png","image/png"},{".jpg","image/jpeg"},{".jpeg","image/jpeg"},{".gif","image/gif"},{".webp","image/webp"},{".ico","image/x-icon"},{".txt","text/plain; charset=utf-8"},
        {".onnx","application/octet-stream"},{".sf2","audio/x-soundfont"},{".sf3","audio/x-soundfont"},{".mid","audio/midi"},{".midi","audio/midi"},{".wav","audio/wav"},
        {".mp3","audio/mpeg"},{".ogg","audio/ogg"},{".flac","audio/flac"},{".mp4","video/mp4"},{".webm","video/webm"},{".pdf","application/pdf"},{".gz","application/gzip"},{".woff2","font/woff2"},{".ttf","font/ttf"},{0,0} };
    for (int i = 0; t[i][0]; i++) if (!strcasecmp(e, t[i][0])) return t[i][1];
    return "application/octet-stream";
}
static void urldecode(char *s) {
    char *o = s; for (; *s; s++) { if (*s == '%' && isxdigit((unsigned char)s[1]) && isxdigit((unsigned char)s[2])) { char h[3] = {s[1], s[2], 0}; *o++ = (char)strtol(h, NULL, 16); s += 2; } else *o++ = *s; } *o = 0;
}
static void urlencode(const char *s, char *o) {
    for (; *s; s++) { if (isalnum((unsigned char)*s) || strchr("-_.~/", *s)) *o++ = *s; else { sprintf(o, "%%%02X", (unsigned char)*s); o += 3; } } *o = 0;
}
static const char *header(const char *req, const char *name, char *out, size_t n) {
    size_t l = strlen(name);
    for (const char *p = strstr(req, "\r\n"); p; p = strstr(p + 2, "\r\n")) {
        if (!strncasecmp(p + 2, name, l) && p[2 + l] == ':') { const char *v = p + 3 + l; while (*v == ' ') v++; size_t k = strcspn(v, "\r"); if (k >= n) k = n - 1; memcpy(out, v, k); out[k] = 0; return out; }
    }
    return NULL;
}
static void send_head(sock_t s, int code, const char *what, const char *type, long long len, const char *extra) {
    char h[1024]; int n = snprintf(h, sizeof h, "HTTP/1.1 %d %s\r\nContent-Type: %s\r\nContent-Length: %lld\r\nAccept-Ranges: bytes\r\nCache-Control: no-cache\r\n"
        "Cross-Origin-Opener-Policy: same-origin\r\nCross-Origin-Embedder-Policy: credentialless\r\nCross-Origin-Resource-Policy: same-origin\r\nX-Content-Type-Options: nosniff\r\nX-HMP: 1\r\n%sConnection: close\r\n\r\n",
        code, what, type, len, extra ? extra : "");
    sendall(s, h, (size_t)n);
}
static void simple(sock_t s, int code, const char *what) { send_head(s, code, what, "text/plain", 0, NULL); }

static void serve_file(sock_t s, const char *path, const char *req, int head, const char *type, const char *extra_in, const char *append) {
    FILE *f = fopen_u8(path, "rb"); if (!f) { simple(s, 404, "Not Found"); return; }
    fseek64(f, 0, SEEK_END); long long size = ftell64(f), app = append ? (long long)strlen(append) : 0, start = 0, end = size + app - 1; int partial = 0;
    char rg[128];
    if (!append && header(req, "Range", rg, sizeof rg) && !strncmp(rg, "bytes=", 6)) {
        char *d = strchr(rg + 6, '-'); if (d) {
            if (d == rg + 6) { long long n = atoll(d + 1); start = size - n; if (start < 0) start = 0; }
            else { start = atoll(rg + 6); if (d[1]) end = atoll(d + 1); }
            if (end >= size) end = size - 1;
            if (start > end || start >= size) { char x[64]; snprintf(x, sizeof x, "Content-Range: bytes */%lld\r\n", size); send_head(s, 416, "Range Not Satisfiable", type, 0, x); fclose(f); return; }
            partial = 1;
        }
    }
    char x[512]; snprintf(x, sizeof x, "%s", extra_in ? extra_in : "");
    if (partial) { char r[96]; snprintf(r, sizeof r, "Content-Range: bytes %lld-%lld/%lld\r\n", start, end, size); strcat(x, r); }
    send_head(s, partial ? 206 : 200, partial ? "Partial Content" : "OK", type, end - start + 1, x);
    if (!head) {
        char *buf = malloc(65536); long long left = (end - start + 1) - (append ? app : 0);
        if (buf) {
            fseek64(f, start, SEEK_SET);
            while (left > 0) { size_t k = fread(buf, 1, (size_t)(left > 65536 ? 65536 : left), f); if (!k) break; if (!sendall(s, buf, k)) { left = -1; break; } left -= (long long)k; }
            free(buf);
        }
        if (append && left == 0) sendall(s, append, (size_t)app);
    }
    fclose(f);
}

static int authed(const char *req, const char *query, int is_page) {   /* per-run token (header, or ?t= for the page itself) */
    char tk[64] = ""; const char *qt = strstr(query, "t=");
    if (header(req, "X-HMP-Token", tk, sizeof tk)) return !strcmp(tk, g_atok);
    return is_page && qt && !strncmp(qt + 2, g_atok, 32);
}
static void handle(sock_t s) {
    char req[32768]; int n = 0;
    while (n < (int)sizeof req - 1) { int k = recv(s, req + n, (int)sizeof req - 1 - n, 0); if (k <= 0) break; n += k; req[n] = 0; if (strstr(req, "\r\n\r\n")) break; }
    if (!strstr(req, "\r\n\r\n")) { sock_close(s); return; }
    g_last = time(NULL);
    char method[8], target[4096], ver[16];
    if (sscanf(req, "%7s %4095s %15s", method, target, ver) != 3) { simple(s, 400, "Bad Request"); sock_close(s); return; }
    int head = !strcmp(method, "HEAD");
    int post = !strcmp(method, "POST");
    if (!head && !post && strcmp(method, "GET")) { simple(s, 405, "Method Not Allowed"); sock_close(s); return; }
    if (post && strncmp(target, "/__hmp_assoc/", 13) && strncmp(target, "/__hmp_getbrowser/", 18)) { simple(s, 405, "Method Not Allowed"); sock_close(s); return; }
    char host[128], hostok[2][64]; snprintf(hostok[0], 64, "127.0.0.1:%d", g_port); snprintf(hostok[1], 64, "localhost:%d", g_port);
    if (!header(req, "Host", host, sizeof host) || (strcmp(host, hostok[0]) && strcmp(host, hostok[1]))) { simple(s, 403, "Forbidden"); sock_close(s); return; }
    char *q = strchr(target, '?'), query[4096] = ""; if (q) { snprintf(query, sizeof query, "%s", q + 1); *q = 0; }
    char *h = strchr(target, '#'); if (h) *h = 0;
    urldecode(target);
    if (!strcmp(target, "/__hmp_launcher_ping")) { send_head(s, 204, "No Content", "text/plain", 0, NULL); }
    else if (!strcmp(target, "/__hmp_register")) {   /* another HMP start hands over a file: only plain local programs (a browser always sends Origin or Sec-Fetch-Site) */
        char tmp[8];
        if (header(req, "Origin", tmp, 8) || header(req, "Sec-Fetch-Site", tmp, 8) || strncmp(query, "p=", 2) || g_ntok >= MAXTOK) { simple(s, 403, "Forbidden"); }
        else { urldecode(query + 2); rand_hex(g_tok[g_ntok].tok); snprintf(g_tok[g_ntok].path, sizeof g_tok[0].path, "%s", query + 2); const char *t = g_tok[g_ntok++].tok; send_head(s, 200, "OK", "text/plain", 32, NULL); sendall(s, t, 32); }
    }
    else if (!strncmp(target, "/__hmp_getbrowser", 17)) {   /* Linux: one-time offer of a browser component for the app window */
#ifndef _WIN32
        if (!authed(req, query, !strcmp(target, "/__hmp_getbrowser") && !post)) simple(s, 403, "Forbidden");
        else if (!strcmp(target, "/__hmp_getbrowser") && !post) { send_head(s, 200, "OK", "text/html; charset=utf-8", sizeof HMP_PAGE2 - 1, "Cache-Control: no-store\r\n"); if (!head) sendall(s, (const char *)HMP_PAGE2, sizeof HMP_PAGE2 - 1); }
        else if (!strcmp(target, "/__hmp_getbrowser/progress")) { char js[400]; int l = getbrowser_json(js, sizeof js); send_head(s, 200, "OK", "application/json", l, NULL); sendall(s, js, (size_t)l); }
        else if (post && !strcmp(target, "/__hmp_getbrowser/start")) { getbrowser_start(); send_head(s, 200, "OK", "application/json", 11, NULL); sendall(s, "{\"ok\":true}", 11); }
        else if (post && !strcmp(target, "/__hmp_getbrowser/decline")) { getbrowser_decline(); send_head(s, 200, "OK", "application/json", 11, NULL); sendall(s, "{\"ok\":true}", 11); }
        else simple(s, 404, "Not Found");
#else
        simple(s, 404, "Not Found");
#endif
    }
    else if (!strncmp(target, "/__hmp_assoc", 12)) {   /* file-type chooser: page + state + apply, protected by the per-run token and the Host check */
        char tk[64] = ""; const char *qt = strstr(query, "t="); int ok = 0;
        if (header(req, "X-HMP-Token", tk, sizeof tk)) ok = !strcmp(tk, g_atok); else if (qt && !strcmp(target, "/__hmp_assoc") && !post) ok = !strncmp(qt + 2, g_atok, 32);
        if (!ok) simple(s, 403, "Forbidden");
        else if (!strcmp(target, "/__hmp_assoc") && !post) { send_head(s, 200, "OK", "text/html; charset=utf-8", HMP_PAGE_LEN, "Cache-Control: no-store\r\n"); if (!head) sendall(s, (const char *)HMP_PAGE, HMP_PAGE_LEN); }
        else if (!strcmp(target, "/__hmp_assoc/state") && !post) { static char st[20000], js[20100]; assoc_state(st, sizeof st); int l = snprintf(js, sizeof js, "{\"exts\":[%s]}", st); send_head(s, 200, "OK", "application/json", l, NULL); sendall(s, js, (size_t)l); }
        else if (post) {
            char cl[24] = "", *body = strstr(req, "\r\n\r\n"); int need = header(req, "Content-Length", cl, sizeof cl) ? atoi(cl) : 0;
            if (!body || need < 0 || need > 20000) { simple(s, 400, "Bad Request"); sock_close(s); return; }
            body += 4; while ((int)(req + n - body) < need && n < (int)sizeof req - 1) { int k = recv(s, req + n, (int)sizeof req - 1 - n, 0); if (k <= 0) break; n += k; }
            req[n] = 0;
            if (!strcmp(target, "/__hmp_assoc/apply")) { static char *ex[1000]; int c = parse_exts(body, ex, 1000), k = 0; char js[1200], sk[800] = ""; for (int i = 0; i < c; i++) { if (denied(ex[i])) { if (strlen(sk) < 700) sprintf(sk + strlen(sk), "%s\"%s\"", sk[0] ? "," : "", ex[i]); } else ex[k++] = ex[i]; }   /* executables and scripts are never registered, whatever the page sends */
            c = k; int r = assoc_apply(ex, c); int l = snprintf(js, sizeof js, "{\"ok\":%s,\"count\":%d,\"skipped\":[%s]}", r ? "true" : "false", c, sk); send_head(s, r ? 200 : 500, r ? "OK" : "Error", "application/json", l, NULL); sendall(s, js, (size_t)l); }
            else if (!strcmp(target, "/__hmp_assoc/done")) { mark_asked(); if (!g_root[0]) g_last = time(NULL) - g_idle + 5; send_head(s, 200, "OK", "application/json", 11, NULL); sendall(s, "{\"ok\":true}", 11); }
            else simple(s, 404, "Not Found");
        } else simple(s, 404, "Not Found");
    }
    else if (!strncmp(target, "/__hmp_open/", 12)) {
        int i; for (i = 0; i < g_ntok; i++) if (!strcmp(g_tok[i].tok, target + 12)) break;
        if (i == g_ntok) simple(s, 404, "Not Found");
        else {
            const char *p = g_tok[i].path, *b = strrchr(p, SEP); b = b ? b + 1 : p;
#ifdef _WIN32
            { const char *b2 = strrchr(p, '/'); if (b2 && b2 + 1 > b) b = b2 + 1; }
#endif
            char en[1024], x[1100]; urlencode(b, en); snprintf(x, sizeof x, "X-HMP-Name: %s\r\n", en);
            serve_file(s, p, req, head, mime(b), x, NULL);
        }
    }
    else {
        const char *rel = target + 1; char path[4096];
        int bad = target[0] != '/' || strchr(target, '\\') || strchr(target, ':') || strstr(target, "..") || strstr(target, "//") || strchr(target, '\0') != target + strlen(target);
        for (const char *p = target; *p && !bad; p++) if (*p == '/' && p[1] == '.') bad = 1;
        if (bad) { simple(s, 404, "Not Found"); sock_close(s); return; }
        int isPage = !*rel || !strcmp(rel, g_page);
        if (!strcmp(target, "/__hmp_launcher.js")) {
            snprintf(path, sizeof path, "%s%cnative_glue%capp%chmp-open.js", g_root, SEP, SEP, SEP);
            FILE *t = fopen_u8(path, "rb");
            if (t) { fclose(t); serve_file(s, path, req, head, "text/javascript", NULL, NULL); }
            else { const char *js = "setInterval(()=>fetch('/__hmp_launcher_ping').catch(()=>{}),15000);"; send_head(s, 200, "OK", "text/javascript", (long long)strlen(js), NULL); if (!head) sendall(s, js, strlen(js)); }
        } else {
            snprintf(path, sizeof path, "%s%c%s", g_root, SEP, isPage ? g_page : rel);
            for (char *c = path; *c; c++) if (*c == '/' && SEP == '\\') *c = '\\';
            serve_file(s, path, req, head, mime(isPage ? g_page : rel), NULL, isPage ? "\n<script src=\"/__hmp_launcher.js\"></script>\n" : NULL);
        }
    }
    sock_close(s);
}
#ifdef _WIN32
static DWORD WINAPI worker(LPVOID p) { handle((sock_t)(uintptr_t)p); return 0; }
#else
static void *worker(void *p) { handle((sock_t)(intptr_t)p); return NULL; }
#endif
static void spawn(sock_t s) {
#ifdef _WIN32
    HANDLE t = CreateThread(NULL, 0, worker, (LPVOID)(uintptr_t)s, 0, NULL); if (t) CloseHandle(t); else sock_close(s);
#else
    pthread_t t; pthread_attr_t a; pthread_attr_init(&a); pthread_attr_setdetachstate(&a, PTHREAD_CREATE_DETACHED);
    if (pthread_create(&t, &a, worker, (void *)(intptr_t)s)) sock_close(s);
    pthread_attr_destroy(&a);
#endif
}
#ifndef _WIN32
static void on_term(int sig) { (void)sig; g_quit = 1; }
#endif

/* ---------- running copy: hand the file over, open another tab ---------- */
static int http_get(int port, const char *path, char *body, size_t n) {
    sock_t s = socket(AF_INET, SOCK_STREAM, 0); if (s == INVALID_SOCKET) return 0;
    struct sockaddr_in a; memset(&a, 0, sizeof a); a.sin_family = AF_INET; a.sin_port = htons((unsigned short)port); a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    if (connect(s, (struct sockaddr *)&a, sizeof a)) { sock_close(s); return 0; }
    char r[8192]; int l = snprintf(r, sizeof r, "GET %s HTTP/1.1\r\nHost: 127.0.0.1:%d\r\nConnection: close\r\n\r\n", path, port); sendall(s, r, (size_t)l);
    char in[2048]; int m = 0, k; while (m < (int)sizeof in - 1 && (k = recv(s, in + m, (int)sizeof in - 1 - m, 0)) > 0) m += k; in[m] = 0; sock_close(s);
    if (!strstr(in, "X-HMP: 1")) return 0;
    char *b = strstr(in, "\r\n\r\n"); if (body) snprintf(body, n, "%s", b ? b + 4 : ""); return 1;
}
static int full_path(const char *in, char *out, size_t n) {
#ifdef _WIN32
    wchar_t w[2048], f[2048]; if (!MultiByteToWideChar(CP_UTF8, 0, in, -1, w, 2048)) return 0; DWORD k = GetFullPathNameW(w, 2048, f, NULL); if (!k || k >= 2048) return 0;
    return WideCharToMultiByte(CP_UTF8, 0, f, -1, out, (int)n, NULL, NULL) > 0;
#else
    char *r = realpath(in, NULL); if (!r) return 0; snprintf(out, n, "%s", r); free(r); return 1;
#endif
}
static int existing_instance(const char *file, int chooser) {
    if (!g_state[0]) return 0;
    FILE *f = fopen_u8(g_state, "rb"); if (!f) return 0; int port = 0; char at[40] = ""; if (fscanf(f, "%d %32s", &port, at) < 1) port = 0; fclose(f);
    if (port <= 0 || !http_get(port, "/__hmp_launcher_ping", NULL, 0)) return 0;
    char url[4600], tok[64] = "";
    if (chooser) { snprintf(url, sizeof url, "http://127.0.0.1:%d/__hmp_assoc?t=%s", port, at); if (!open_app(url)) fatal_open("no browser found"); return 1; }
    if (file) { char e[4400], q[4500]; urlencode(file, e); snprintf(q, sizeof q, "/__hmp_register?p=%s", e); if (!http_get(port, q, tok, sizeof tok) || strlen(tok) != 32) tok[0] = 0; }
    snprintf(url, sizeof url, "http://127.0.0.1:%d/%s%s%s", port, g_page, tok[0] ? "#hmp-open=" : "", tok);
    if (!open_app(url)) fatal_open("no browser found");
    return 1;
}
static int has_page(const char *dir) { char p[2300]; snprintf(p, sizeof p, "%s%c%s", dir, SEP, g_page); FILE *f = fopen_u8(p, "rb"); if (f) { fclose(f); return 1; } return 0; }
static int find_root(void) {
    char d[2048]; const char *env = getenv("HMP_ROOT");   /* explicit folder (tests, unusual layouts) */
    if (env && *env && has_page(env)) { snprintf(g_root, sizeof g_root, "%s", env); return 1; }
    exe_dir(d, sizeof d);
    if (d[0] && has_page(d)) { snprintf(g_root, sizeof g_root, "%s", d); return 1; }
    char *s = strrchr(d, SEP); if (s) { *s = 0; if (d[0] && has_page(d)) { snprintf(g_root, sizeof g_root, "%s", d); return 1; } }
#ifndef _WIN32
    if (has_page("/opt/hmp-web")) { snprintf(g_root, sizeof g_root, "/opt/hmp-web"); return 1; }
#endif
    return 0;
}


/* ---------- optional file types (opt-in; the page file-types.html decides, nothing is registered until the user presses Apply) ----------
 * Windows: per-user keys only (HKCU): "Open with" and the Default apps page; Windows keeps its own protected default choice (UserChoice is never touched).
 * Linux:   ~/.local/share/applications/hmp-web.desktop + ~/.config/mimeapps.list through xdg-mime. MIME types come from /usr/share/mime/globs2.
 * assoc_apply() registers EXACTLY the given set (everything registered before is removed first). Undo: --unassociate. */
#ifdef _WIN32
static void reg_set(const wchar_t *key, const wchar_t *name, const wchar_t *val) { RegSetKeyValueW(HKEY_CURRENT_USER, key, name, REG_SZ, val, (DWORD)((wcslen(val) + 1) * 2)); }
#define CAPS L"Software\\HMP\\Capabilities\\FileAssociations"
static int assoc_state(char *out, size_t cap) {
    HKEY k; size_t n = 0; out[0] = 0;
    if (RegOpenKeyExW(HKEY_CURRENT_USER, CAPS, 0, KEY_READ, &k) == ERROR_SUCCESS) {
        wchar_t nm[100]; for (DWORD i = 0;; i++) { DWORD l = 100; if (RegEnumValueW(k, i, nm, &l, NULL, NULL, NULL, NULL) != ERROR_SUCCESS) break;
            char u[300]; if (nm[0] == L'.' && WideCharToMultiByte(CP_UTF8, 0, nm + 1, -1, u, sizeof u, NULL, NULL) > 0 && n + strlen(u) + 4 < cap) n += (size_t)sprintf(out + n, "%s\"%s\"", n ? "," : "", u); }
        RegCloseKey(k);
    }
    return 1;
}
static int assoc_apply(char **exts, int n) {
    wchar_t exe[2048], cmd[2200], k[200], w[100]; if (!GetModuleFileNameW(NULL, exe, 2048)) return 0;
    HKEY h; if (RegOpenKeyExW(HKEY_CURRENT_USER, CAPS, 0, KEY_READ, &h) == ERROR_SUCCESS) {   /* remove the previous set */
        for (DWORD i = 0;; i++) { DWORD l = 100; if (RegEnumValueW(h, i, w, &l, NULL, NULL, NULL, NULL) != ERROR_SUCCESS) break; swprintf(k, 200, L"Software\\Classes\\%ls\\OpenWithProgids", w); RegDeleteKeyValueW(HKEY_CURRENT_USER, k, L"HMP.File"); }
        RegCloseKey(h);
    }
    RegDeleteTreeW(HKEY_CURRENT_USER, L"Software\\Classes\\HMP.File"); RegDeleteTreeW(HKEY_CURRENT_USER, L"Software\\HMP\\Capabilities");
    RegDeleteKeyValueW(HKEY_CURRENT_USER, L"Software\\RegisteredApplications", L"HMP");
    if (n > 0) {
        swprintf(cmd, 2200, L"\"%ls\" \"%%1\"", exe);
        reg_set(L"Software\\Classes\\HMP.File", NULL, L"HMP file");
        reg_set(L"Software\\Classes\\HMP.File\\shell\\open\\command", NULL, cmd);
        swprintf(cmd, 2200, L"%ls,0", exe); reg_set(L"Software\\Classes\\HMP.File\\DefaultIcon", NULL, cmd);
        reg_set(L"Software\\HMP\\Capabilities", L"ApplicationName", L"HMP");
        reg_set(L"Software\\HMP\\Capabilities", L"ApplicationDescription", L"Open huge audio, video, MIDI, image, document and CAD files");
        reg_set(L"Software\\RegisteredApplications", L"HMP", L"Software\\HMP\\Capabilities");
        for (int i = 0; i < n; i++) { swprintf(w, 100, L".%hs", exts[i]); swprintf(k, 200, L"Software\\Classes\\%ls\\OpenWithProgids", w); reg_set(k, L"HMP.File", L""); reg_set(CAPS, w, L"HMP.File"); }
    }
    SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, NULL, NULL);
    return 1;
}
static int asked_before(void) { DWORD n = 0; return RegGetValueW(HKEY_CURRENT_USER, L"Software\\HMP", L"FileTypesAsked", RRF_RT_REG_SZ, NULL, NULL, &n) == ERROR_SUCCESS; }
static void mark_asked(void) { reg_set(L"Software\\HMP", L"FileTypesAsked", L"1"); }
#else
static int run_quiet(char *const argv[]) {
    pid_t c = fork(); if (c < 0) return -1;
    if (c == 0) { int n = open("/dev/null", O_RDWR); if (n >= 0) { dup2(n, 0); dup2(n, 1); dup2(n, 2); } execvp(argv[0], argv); _exit(127); }
    int st; waitpid(c, &st, 0); return WIFEXITED(st) ? WEXITSTATUS(st) : -1;
}
static void xdg_path(char *out, size_t n, const char *env, const char *rel, const char *file) {   /* $XDG_*_HOME or ~/rel, then /file */
    const char *e = getenv(env), *h = getenv("HOME"); if (e && *e) snprintf(out, n, "%s/%s", e, file); else snprintf(out, n, "%s/%s/%s", h ? h : "", rel, file);
}
static void mkdirs(char *path) { for (char *c = path + 1; *c; c++) if (*c == '/') { *c = 0; mkdir(path, 0755); *c = '/'; } }
static void types_path(char *p, size_t n) { xdg_path(p, n, "XDG_CONFIG_HOME", ".config", "hmp-web/types"); }
static int assoc_state(char *out, size_t cap) {
    char p[1024]; types_path(p, sizeof p); out[0] = 0; FILE *f = fopen(p, "r"); if (!f) return 1;
    char e[64]; size_t n = 0; while (fscanf(f, "%60s", e) == 1) if (n + strlen(e) + 4 < cap) n += (size_t)sprintf(out + n, "%s\"%s\"", n ? "," : "", e);
    fclose(f); return 1;
}
static void drop_defaults(void) {   /* remove our "mime=hmp-web.desktop" lines from mimeapps.list */
    char p[1024], t[1100]; xdg_path(p, sizeof p, "XDG_CONFIG_HOME", ".config", "mimeapps.list"); snprintf(t, sizeof t, "%s.hmp-tmp", p);
    FILE *in = fopen(p, "r"), *o; if (!in) return; if (!(o = fopen(t, "w"))) { fclose(in); return; }
    char line[2048]; while (fgets(line, sizeof line, in)) { size_t l = strcspn(line, "\r\n"); if (l >= 16 && !strncmp(line + l - 16, "=hmp-web.desktop", 16)) continue; fputs(line, o); }
    fclose(in); fclose(o); rename(t, p);
}
static int assoc_apply(char **exts, int n) {
    char desk[1024], tp[1024], dir[1024]; xdg_path(desk, sizeof desk, "XDG_DATA_HOME", ".local/share", "applications/hmp-web.desktop"); types_path(tp, sizeof tp);
    snprintf(dir, sizeof dir, "%s", desk); *strrchr(dir, '/') = 0;
    drop_defaults(); remove(desk); remove(tp);
    if (n > 0) {
        char exe[2048]; ssize_t k = readlink("/proc/self/exe", exe, sizeof exe - 1); if (k <= 0) return 0; exe[k] = 0;
        char tmp[1024]; snprintf(tmp, sizeof tmp, "%s", desk); mkdirs(tmp); snprintf(tmp, sizeof tmp, "%s", tp); mkdirs(tmp);
        /* extension -> MIME type through the system table (/usr/share/mime/globs2: "weight:mime:*.ext") */
        static char mimes[60000], want[40000]; mimes[0] = 0; want[0] = ' ';  want[1] = 0;
        for (int i = 0; i < n; i++) { strcat(want, exts[i]); strcat(want, " "); }
        FILE *g = fopen("/usr/share/mime/globs2", "r"); char line[512];
        while (g && fgets(line, sizeof line, g)) {
            char *m = strchr(line, ':'), *e; if (!m || line[0] == '#') continue; m++; e = strchr(m, ':'); if (!e) continue; *e++ = 0;
            if (strncmp(e, "*.", 2)) continue; e += 2; e[strcspn(e, ":\r\n")] = 0;
            char probe[80]; snprintf(probe, sizeof probe, " %s ", e); for (char *c = probe; *c; c++) *c = (char)tolower((unsigned char)*c);
            char mp[300]; snprintf(mp, sizeof mp, "%s;", m);
            if (strstr(want, probe) && !strstr(mimes, mp) && strlen(mimes) + strlen(mp) < sizeof mimes - 1) strcat(mimes, mp);
        }
        if (g) fclose(g);
        FILE *f = fopen(desk, "w"); if (!f) return 0;
        fprintf(f, "[Desktop Entry]\nType=Application\nName=HMP\nGenericName=Viewer for huge files\nComment=Open huge audio, video, MIDI, image, document and CAD files\nExec=\"%s\" %%f\nTerminal=false\nCategories=AudioVideo;Player;Viewer;\nMimeType=%s\n", exe, mimes);
        fclose(f);
        f = fopen(tp, "w"); if (f) { for (int i = 0; i < n; i++) fprintf(f, "%s\n", exts[i]); fclose(f); }
        char *u[] = { "update-desktop-database", dir, 0 }; run_quiet(u);
        static char *av[3000]; int c = 0; av[c++] = "xdg-mime"; av[c++] = "default"; av[c++] = "hmp-web.desktop";   /* one call: every chosen type -> HMP */
        for (char *t = strtok(mimes, ";"); t && c < 2990; t = strtok(NULL, ";")) av[c++] = t; av[c] = 0; run_quiet(av);
    } else { char *u[] = { "update-desktop-database", dir, 0 }; run_quiet(u); }
    return 1;
}
static int asked_before(void) { char p[1024]; xdg_path(p, sizeof p, "XDG_CONFIG_HOME", ".config", "hmp-web/asked"); FILE *f = fopen(p, "r"); if (f) { fclose(f); return 1; } return 0; }
static void mark_asked(void) { char p[1024], q[1024]; xdg_path(p, sizeof p, "XDG_CONFIG_HOME", ".config", "hmp-web/asked"); snprintf(q, sizeof q, "%s", p); mkdirs(q); FILE *f = fopen(p, "w"); if (f) { fputs("1\n", f); fclose(f); } }
#endif
static int denied(const char *e) { char p[80]; snprintf(p, sizeof p, " %s ", e); for (char *q = p; *q; q++) *q = (char)tolower((unsigned char)*q); return strstr(HMP_DENY, p) != NULL; }
/* POST body {"exts":["mid","mp3",...]} -> list of plain extension names (letters, digits, _ + -) */
static int parse_exts(char *body, char **out, int max) {
    int n = 0; char *p = strstr(body, "\"exts\""); if (!p || !(p = strchr(p, '['))) return 0;
    for (p++; *p && *p != ']' && n < max; p++) {
        if (*p != '"') continue; char *e = ++p; while (*p && *p != '"') p++; if (!*p) break; *p = 0;
        int ok = (p - e) > 0 && (p - e) < 40; for (char *c = e; *c && ok; c++) ok = isalnum((unsigned char)*c) || *c == '_' || *c == '+' || *c == '-';
        if (ok) out[n++] = e;
    }
    return n;
}


/* ---------- the app window ----------
 * HMP opens in its own window with no tabs or address bar: a Chromium-based browser started in --app mode with its own profile folder
 * (so it is a separate process and window, and the page keeps cross-origin isolation, WebAssembly threads, WebGPU, OPFS).
 * Windows: Edge (every Windows 10/11 has it), else Chrome/Brave.  Linux: Chrome, Chromium, Edge or Brave.
 * Nothing suitable found: the system's default browser (a normal tab; Firefox has no app mode). */
#ifdef _WIN32
static int find_browser(wchar_t *out, size_t n) {
    static const wchar_t *names[] = { L"msedge.exe", L"chrome.exe", L"brave.exe", 0 };
    static const wchar_t *rel[] = { L"%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe", L"%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe",
        L"%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe", L"%ProgramFiles(x86)%\\Google\\Chrome\\Application\\chrome.exe", L"%LOCALAPPDATA%\\Google\\Chrome\\Application\\chrome.exe", 0 };
    for (int i = 0; names[i]; i++) for (int h = 0; h < 2; h++) {
        wchar_t key[300], v[1024]; DWORD sz = sizeof v; swprintf(key, 300, L"Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\%ls", names[i]);
        if (RegGetValueW(h ? HKEY_CURRENT_USER : HKEY_LOCAL_MACHINE, key, NULL, RRF_RT_REG_SZ, NULL, v, &sz) == ERROR_SUCCESS) {
            wchar_t *p = v; if (*p == L'"') { p++; wchar_t *q = wcschr(p, L'"'); if (q) *q = 0; }
            if (GetFileAttributesW(p) != INVALID_FILE_ATTRIBUTES) { wcsncpy(out, p, n - 1); out[n - 1] = 0; return 1; }
        }
    }
    for (int i = 0; rel[i]; i++) { wchar_t v[1024]; if (ExpandEnvironmentStringsW(rel[i], v, 1024) && GetFileAttributesW(v) != INVALID_FILE_ATTRIBUTES) { wcsncpy(out, v, n - 1); out[n - 1] = 0; return 1; } }
    return 0;
}
static int open_app(const char *url) {
    if (g_nobrowser) return open_url(url);
    wchar_t exe[1024], w[4096], cmd[6000], prof[1024], la[900];
    if (find_browser(exe, 1024) && GetEnvironmentVariableW(L"LOCALAPPDATA", la, 900)) {
        MultiByteToWideChar(CP_UTF8, 0, url, -1, w, 4096); swprintf(prof, 1024, L"%ls\\HMP\\Browser", la);
        swprintf(cmd, 6000, L"\"%ls\" --app=\"%ls\" --user-data-dir=\"%ls\" --window-size=1280,860 --no-first-run --no-default-browser-check", exe, w, prof);
        STARTUPINFOW si = { sizeof si }; PROCESS_INFORMATION pi;
        if (CreateProcessW(exe, cmd, NULL, NULL, FALSE, 0, NULL, NULL, &si, &pi)) { CloseHandle(pi.hThread); if (!g_child) { g_child = pi.hProcess; g_child_start = time(NULL); } else CloseHandle(pi.hProcess); return 1; }
    }
    return open_url(url);
}
static int child_gone(void) { return g_child && time(NULL) - g_child_start > 5 && WaitForSingleObject(g_child, 0) == WAIT_OBJECT_0; }
#else
/* ---- Linux: system Chromium-family browser, else our downloaded component, else (one-time offer) download it, else default browser ---- */
static void data_dir(char *o, size_t n) { xdg_path(o, n, "XDG_DATA_HOME", ".local/share", "hmp-web"); }
static int which_exe(const char *name, char *out, size_t n) {
    const char *p = getenv("PATH"); if (!p) return 0;
    while (*p) { size_t l = strcspn(p, ":"); char c[1200]; snprintf(c, sizeof c, "%.*s/%s", (int)l, p, name); if (l && access(c, X_OK) == 0) { snprintf(out, n, "%s", c); return 1; } p += l; if (*p == ':') p++; }
    return 0;
}
static const char *SYS_BROWSERS[] = { "google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "microsoft-edge-stable", "brave-browser", 0 };
static int has_system_browser(void) { char t[1200]; for (int i = 0; SYS_BROWSERS[i]; i++) if (which_exe(SYS_BROWSERS[i], t, sizeof t)) return 1; return 0; }
static int component_path(char *o, size_t n) { char d[1100]; data_dir(d, sizeof d); snprintf(o, n, "%s/browser/chrome", d); return access(o, X_OK) == 0; }
static void flag_path(char *o, size_t n) { xdg_path(o, n, "XDG_CONFIG_HOME", ".config", "hmp-web/browser-declined"); }
static int browser_declined(void) { char p[1100]; flag_path(p, sizeof p); return access(p, F_OK) == 0; }
/* try one browser executable; returns 1 started, 0 not usable. nosb: add --no-sandbox (only for our own downloaded copy, isolated profile, local app URL) */
static int launch(const char *exe, int by_name, const char *a_app, const char *a_dir, int nosb, int *exited_bad) {
    pid_t c = fork(); if (c < 0) return 0;
    if (c == 0) { int n = open("/dev/null", O_RDWR); if (n >= 0) { dup2(n, 0); dup2(n, 1); dup2(n, 2); } setsid();
        const char *sb = nosb ? "--no-sandbox" : "--enable-features=";
        if (by_name) execlp(exe, exe, a_app, a_dir, "--class=HMP", "--name=hmp-web", "--window-size=1280,860", "--no-first-run", "--no-default-browser-check", sb, (char *)0);
        else execl(exe, exe, a_app, a_dir, "--class=HMP", "--name=hmp-web", "--window-size=1280,860", "--no-first-run", "--no-default-browser-check", sb, (char *)0);
        _exit(127); }
    int st = 0, done = 0; for (int t = 0; t < 40 && !done; t++) { struct timespec ts = {0, 100000000}; nanosleep(&ts, NULL); done = waitpid(c, &st, WNOHANG) == c; }
    if (done && WIFEXITED(st) && WEXITSTATUS(st) == 127) return 0;                       /* not runnable */
    if (done && exited_bad && (!WIFEXITED(st) || WEXITSTATUS(st) != 0)) { *exited_bad = 1; return 0; }   /* died at once (e.g. no sandbox) */
    if (!done && !g_child) { g_child = c; g_child_start = time(NULL); }
    return 1;
}
static int open_app(const char *url) {
    if (g_nobrowser) return open_url(url);
    char prof[1100], a_app[4700], a_dir[1200], comp[1200]; xdg_path(prof, sizeof prof, "XDG_CONFIG_HOME", ".config", "hmp-web/profile");
    snprintf(a_app, sizeof a_app, "--app=%s", url); snprintf(a_dir, sizeof a_dir, "--user-data-dir=%s", prof);
    for (int i = 0; SYS_BROWSERS[i]; i++) if (launch(SYS_BROWSERS[i], 1, a_app, a_dir, 0, NULL)) return 1;
    if (component_path(comp, sizeof comp)) {   /* our own copy: sandbox on; if it dies at once (no user namespaces) retry without it */
        int bad = 0; if (launch(comp, 0, a_app, a_dir, 0, &bad)) return 1;
        if (bad && launch(comp, 0, a_app, a_dir, 1, NULL)) return 1;
    }
    return open_url(url);   /* last resort: the default browser (a normal tab) */
}
static int child_gone(void) { int st; return g_child && time(NULL) - g_child_start > 5 && waitpid(g_child, &st, WNOHANG) == g_child; }
/* ---- on-demand download of the pinned official Chrome for Testing build (shell tools: curl or wget, sha256sum, unzip or python3) ---- */
static volatile int g_dl_state, g_dl_pct; static char g_dl_err[200];   /* state: 0 idle, 1 running, 2 done, 3 failed */
static const char DL_SCRIPT[] =
 "d=\"$1\"; mkdir -p \"$d\" || exit 2\n"
 "av=$(df -Pk \"$d\" | awk 'NR==2{print $4}'); [ \"${av:-0}\" -gt 700000 ] || exit 3\n"
 "p=\"$d/browser.zip.part\"\n"
 "if command -v curl >/dev/null 2>&1; then curl -fsSL -C - --retry 3 -o \"$p\" \"$2\" || exit 4\n"
 "elif command -v wget >/dev/null 2>&1; then wget -q -c -O \"$p\" \"$2\" || exit 4; else exit 6; fi\n"
 "h=$(sha256sum \"$p\" | cut -d' ' -f1); [ \"$h\" = \"$3\" ] || { rm -f \"$p\"; exit 5; }\n"
 "rm -rf \"$d/browser.tmp\" \"$d/browser\"; mkdir -p \"$d/browser.tmp\" || exit 7\n"
 "if command -v unzip >/dev/null 2>&1; then unzip -q \"$p\" -d \"$d/browser.tmp\" || exit 7\n"
 "elif command -v python3 >/dev/null 2>&1; then python3 -I -m zipfile -e \"$p\" \"$d/browser.tmp\" || exit 7; else exit 6; fi\n"
 "chmod u+x \"$d/browser.tmp/chrome-linux64/chrome\" \"$d/browser.tmp/chrome-linux64/chrome_crashpad_handler\" 2>/dev/null\n"
 "mv \"$d/browser.tmp/chrome-linux64\" \"$d/browser\" && rm -rf \"$d/browser.tmp\" \"$p\" || { rm -rf \"$d/browser.tmp\" \"$d/browser\"; exit 7; }\n";
static void *dl_thread(void *x) {
    (void)x; char d[1100], part[1200]; data_dir(d, sizeof d); snprintf(part, sizeof part, "%s/browser.zip.part", d);
    const char *url = getenv("HMP_TEST_PIN_URL"), *sha = getenv("HMP_TEST_PIN_SHA");   /* tests only: a local fake server */
    if (!url || !sha) { url = PIN_URL; sha = PIN_SHA; }
    pid_t c = fork();
    if (c == 0) { int n = open("/dev/null", O_RDWR); if (n >= 0) { dup2(n, 0); dup2(n, 1); dup2(n, 2); } execl("/bin/sh", "sh", "-c", DL_SCRIPT, "sh", d, url, sha, (char *)0); _exit(127); }
    int st = 0; for (;;) { if (c < 0 || waitpid(c, &st, WNOHANG) == c) break; struct stat sb; if (!stat(part, &sb)) { int pc = (int)(sb.st_size * 98 / PIN_SIZE); g_dl_pct = pc > 98 ? 98 : pc; } struct timespec ts = {0, 500000000}; nanosleep(&ts, NULL); }
    int code = c < 0 ? 127 : (WIFEXITED(st) ? WEXITSTATUS(st) : 127);
    if (code == 0) { g_dl_pct = 100; g_dl_state = 2; }
    else { const char *m = code == 3 ? "There is not enough free disk space (about 700 MB needed)." : code == 5 ? "The download did not match the expected checksum, so it was discarded." : code == 6 ? "A download tool is missing (install curl or wget, and unzip)." : "The download did not work. Please check your internet connection.";
           snprintf(g_dl_err, sizeof g_dl_err, "%s", m); g_dl_state = 3; }
    open_app(g_app_url);   /* downloaded copy (or, after a failure, the default browser) */
    return NULL;
}
static void getbrowser_start(void) { if (g_dl_state == 1) return; g_dl_state = 1; g_dl_pct = 0; pthread_t t; if (!pthread_create(&t, NULL, dl_thread, NULL)) pthread_detach(t); else { g_dl_state = 3; snprintf(g_dl_err, sizeof g_dl_err, "Could not start the download."); } }
static void getbrowser_decline(void) { char p[1100], q[1100]; flag_path(p, sizeof p); snprintf(q, sizeof q, "%s", p); mkdirs(q); FILE *f = fopen(p, "w"); if (f) { fputs("1\n", f); fclose(f); } open_url(g_app_url); }
static int getbrowser_json(char *o, size_t n) { return snprintf(o, n, "{\"state\":%d,\"percent\":%d,\"error\":\"%s\"}", g_dl_state, g_dl_pct, g_dl_state == 3 ? g_dl_err : ""); }
#endif

static int app_main(int argc, char **argv) {
    const char *file = NULL; int assoc_mode = 0, getb_forced = 0;
    for (int i = 1; i < argc; i++) {
        if (!strcmp(argv[i], "--help") || !strcmp(argv[i], "-h")) {
            const char *h = "HMP Web\nUsage: hmp [--no-browser] [--port N] [--idle SECONDS] [--page NAME] [--associate | --unassociate] [--version] [FILE]\nOpens HMP in your browser (local copy next to this program, else the hosted site).";
#ifdef _WIN32
            message(h);
#else
            puts(h);
#endif
            return 0;
        }
        if (!strcmp(argv[i], "--version")) { char v[64]; snprintf(v, sizeof v, "hmp-web " HMP_VERSION); 
#ifdef _WIN32
            message(v);
#else
            puts(v);
#endif
            return 0; }
        else if (!strcmp(argv[i], "--unassociate")) { assoc_apply(NULL, 0); return 0; }
        else if (!strcmp(argv[i], "--associate")) assoc_mode = 1;
#ifndef _WIN32
        else if (!strcmp(argv[i], "--remove-browser")) { char d[1100], b[1200], f[1100]; data_dir(d, sizeof d); snprintf(b, sizeof b, "%s/browser", d); char *a[] = { "rm", "-rf", b, 0 }; run_quiet(a); flag_path(f, sizeof f); remove(f); return 0; }
        else if (!strcmp(argv[i], "--get-browser")) { char f[1100]; flag_path(f, sizeof f); remove(f); getb_forced = 1; }
#endif
        else if (!strcmp(argv[i], "--no-browser")) g_nobrowser = 1;
        else if (i + 1 < argc && !strcmp(argv[i], "--port")) g_port = atoi(argv[++i]);
        else if (i + 1 < argc && !strcmp(argv[i], "--idle")) g_idle = atoi(argv[++i]);
        else if (i + 1 < argc && !strcmp(argv[i], "--page")) snprintf(g_page, sizeof g_page, "%s", argv[++i]);
        else if (argv[i][0] != '-') file = argv[i];
    }
    static char fp[2048]; if (file) { if (!strncmp(file, "file://", 7)) { static char u[2048]; snprintf(u, sizeof u, "%s", file + 7); urldecode(u); file = u; } if (full_path(file, fp, sizeof fp)) file = fp; else { message("HMP could not find that file."); file = NULL; } }
    state_path();
    int have_root = find_root();
    int getb = 0;   /* Linux: no browser that can show an app window -> offer the one-time component download */
#ifndef _WIN32
    { char cp[1200]; getb = getb_forced || (!g_nobrowser && !assoc_mode && !has_system_browser() && !component_path(cp, sizeof cp) && !browser_declined()); }
#endif
    int chooser = assoc_mode || (!g_nobrowser && !asked_before() && !getb);   /* first run: offer the file-type page once */
    if (!have_root && !chooser && !getb) {   /* baseline: hosted site, immediately, no server */
        if (!open_app(HOSTED_URL)) fatal_open("no browser found");
        return 0;
    }
    if (existing_instance(file, assoc_mode)) return 0;
#ifdef _WIN32
    WSADATA w; if (WSAStartup(MAKEWORD(2, 2), &w)) { if (!open_url(HOSTED_URL)) fatal_open("network unavailable"); return 0; }
#else
    signal(SIGPIPE, SIG_IGN); signal(SIGTERM, on_term); signal(SIGINT, on_term);
#endif
    sock_t ls = socket(AF_INET, SOCK_STREAM, 0); struct sockaddr_in a; memset(&a, 0, sizeof a);
    a.sin_family = AF_INET; a.sin_addr.s_addr = htonl(INADDR_LOOPBACK); a.sin_port = htons((unsigned short)g_port);
    socklen_t al = sizeof a;
    if (ls == INVALID_SOCKET || bind(ls, (struct sockaddr *)&a, sizeof a) || listen(ls, 64) || getsockname(ls, (struct sockaddr *)&a, &al)) {
        { if (!open_url(HOSTED_URL)) fatal_open("local server unavailable"); return 0; }   /* never just fail: hosted site */
    }
    g_port = ntohs(a.sin_port); g_last = time(NULL); rand_hex(g_atok);
    if (g_state[0]) { FILE *f = fopen_u8(g_state, "wb"); if (f) { fprintf(f, "%d\n%s\n", g_port, g_atok); fclose(f); } }
    char url[4600], tok[64] = "";
    if (!assoc_mode) {   /* the app itself: local folder when present, else the hosted site */
        if (file && have_root) { rand_hex(g_tok[0].tok); snprintf(g_tok[0].path, sizeof g_tok[0].path, "%s", file); g_ntok = 1; snprintf(tok, sizeof tok, "#hmp-open=%s", g_tok[0].tok); }
        if (have_root) snprintf(url, sizeof url, "http://127.0.0.1:%d/%s%s", g_port, g_page, tok); else snprintf(url, sizeof url, "%s", HOSTED_URL);
        snprintf(g_app_url, sizeof g_app_url, "%s", url);
        if (getb) { snprintf(url, sizeof url, "http://127.0.0.1:%d/__hmp_getbrowser?t=%s", g_port, g_atok); open_url(url); }   /* the question is shown in the default browser */
        else if (!open_app(url)) { if (!open_app(HOSTED_URL)) fatal_open("no browser found"); }
    }
    if (chooser) { snprintf(url, sizeof url, "http://127.0.0.1:%d/__hmp_assoc?t=%s", g_port, g_atok); open_app(url); }
    while (!g_quit) {
        fd_set fs; FD_ZERO(&fs); FD_SET(ls, &fs); struct timeval tv = {1, 0};
        int r = select((int)ls + 1, &fs, NULL, NULL, &tv);
        if (r > 0) { sock_t c = accept(ls, NULL, NULL); if (c != INVALID_SOCKET) spawn(c); }
        if (time(NULL) - g_last > g_idle || child_gone()) break;   /* idle, or the app window was closed */
    }
    if (g_state[0]) remove(g_state);
    sock_close(ls);
    return 0;
}

#ifdef _WIN32
int WINAPI wWinMain(HINSTANCE i, HINSTANCE p, PWSTR cmd, int show) {
    (void)i; (void)p; (void)cmd; (void)show; int argc; wchar_t **w = CommandLineToArgvW(GetCommandLineW(), &argc); if (!w) return 1;
    char **argv = calloc((size_t)argc + 1, sizeof *argv);
    for (int k = 0; k < argc; k++) { argv[k] = malloc(4096); WideCharToMultiByte(CP_UTF8, 0, w[k], -1, argv[k], 4096, NULL, NULL); }
    return app_main(argc, argv);
}
#else
int main(int argc, char **argv) { return app_main(argc, argv); }
#endif
