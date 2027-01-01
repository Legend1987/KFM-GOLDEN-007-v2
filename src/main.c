/*
 * WebKit Autoloader Installer - Main Entry Point
 *
 * This is a native PS5 ELF that starts a temporary HTTP server, opens the
 * browser to cache a page (or set of pages), installs the homescreen shortcut
 * once the cache is complete (via the /install route), then exits. On
 * subsequent launches from the homescreen, the cached content loads offline.
 *
 * This file handles: process init, signal setup, MHD lifecycle, shutdown.
 */

#include <errno.h>
#include <fcntl.h>
#include <microhttpd.h>
#include <arpa/inet.h>
#include <netinet/in.h>
#include <signal.h>
#include <sys/socket.h>
#include <stdatomic.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <sys/sysctl.h>
#include <unistd.h>

#include "wkali.h"
#include "http_server.h"
#include "ps5_launcher.h"
#include "inflate.h"
#include "embedded_autoload.h"
#include "embedded_karken.h"

static int write_blob_file(const char *path, const unsigned char *data,
                           unsigned int stored_size, unsigned int original_size,
                           int compressed) {
    unsigned char *inflated = NULL;
    const unsigned char *source = data;
    size_t size = stored_size;

    if (compressed) {
        inflated = malloc(original_size);
        if (!inflated) return -1;
        unsigned long destlen = original_size;
        unsigned long sourcelen = stored_size;
        int err = puff(inflated, &destlen, data, &sourcelen);
        if (err != 0 || destlen != original_size) {
            free(inflated);
            return -1;
        }
        source = inflated;
        size = destlen;
    }

    if (size < 4 || source[0] != 0x7f || source[1] != 'E' || source[2] != 'L' || source[3] != 'F') {
        free(inflated);
        return -1;
    }

    char temporary[512];
    int path_len = snprintf(temporary, sizeof(temporary), "%s.tmp", path);
    if (path_len <= 0 || (size_t)path_len >= sizeof(temporary)) {
        free(inflated);
        return -1;
    }
    int fd = open(temporary, O_WRONLY | O_CREAT | O_TRUNC, 0644);
    if (fd < 0) {
        free(inflated);
        return -1;
    }
    size_t offset = 0;
    while (offset < size) {
        ssize_t written = write(fd, source + offset, size - offset);
        if (written <= 0) {
            close(fd);
            unlink(temporary);
            free(inflated);
            return -1;
        }
        offset += (size_t)written;
    }
    int failed = close(fd) != 0;
    if (!failed && rename(temporary, path) != 0) failed = 1;
    if (failed) unlink(temporary);
    free(inflated);
    return failed ? -1 : 0;
}

static int write_text_file(const char *path, const char *text) {
    /* Text manifests are deliberately handled separately from ELF validation. */
    char temporary[512];
    int path_len = snprintf(temporary, sizeof(temporary), "%s.tmp", path);
    if (path_len <= 0 || (size_t)path_len >= sizeof(temporary)) return -1;
    int fd = open(temporary, O_WRONLY | O_CREAT | O_TRUNC, 0644);
    if (fd < 0) return -1;
    size_t length = strlen(text), offset = 0;
    while (offset < length) {
        ssize_t written = write(fd, text + offset, length - offset);
        if (written <= 0) { close(fd); unlink(temporary); return -1; }
        offset += (size_t)written;
    }
    if (close(fd) != 0 || rename(temporary, path) != 0) {
        unlink(temporary);
        return -1;
    }
    return 0;
}

static int write_raw_file(const char *path, const unsigned char *data,
                          unsigned int size) {
    char temporary[512];
    int path_len = snprintf(temporary, sizeof(temporary), "%s.tmp", path);
    if (path_len <= 0 || (size_t)path_len >= sizeof(temporary)) return -1;
    int fd = open(temporary, O_WRONLY | O_CREAT | O_TRUNC, 0644);
    if (fd < 0) return -1;
    size_t offset = 0;
    while (offset < size) {
        ssize_t written = write(fd, data + offset, size - offset);
        if (written <= 0) { close(fd); unlink(temporary); return -1; }
        offset += (size_t)written;
    }
    if (close(fd) != 0 || rename(temporary, path) != 0) {
        unlink(temporary);
        return -1;
    }
    return 0;
}

static int write_karken_profile(void) {
    static const char karken_dir[] = "/data/golden/karken";
    static const char config_dir[] = "/data/ps5_autoloader";
    static const char config_path[] = "/data/ps5_autoloader/autoload.txt";
    static const char config[] =
        "# GOLDEN v2 KARKEN profile — LZMA compressed bootstrapper\n"
        "/data/golden/karken/kstuff-14.00.elf\n"
        "!1000\n"
        "/data/golden/karken/bootstrapper-14.00.elf.lzma\n";
    static const char manifest[] =
        "{\"profile\":\"KARKEN-14.00\",\"kstuff\":\"ready\",\"bootstrapper\":\"lzma\",\"state\":\"installed\"}\n";

    if (mkdir(karken_dir, 0755) != 0 && errno != EEXIST) return -1;
    if (mkdir(config_dir, 0755) != 0 && errno != EEXIST) return -1;
    /* kstuff: decompress from DEFLATE and write raw (small, 2 MB) */
    if (write_blob_file("/data/golden/karken/kstuff-14.00.elf",
                        karken_kstuff_data, karken_kstuff_size,
                        karken_kstuff_orig_size, karken_kstuff_compressed) != 0)
        return -1;
    /* bootstrapper: write as LZMA blob (~7.7 MB instead of 43 MB raw) */
    if (write_raw_file("/data/golden/karken/bootstrapper-14.00.elf.lzma",
                       karken_bootstrapper_lzma_data,
                       karken_bootstrapper_lzma_size) != 0)
        return -1;
    if (write_text_file(config_path, config) != 0) return -1;
    if (write_text_file("/data/golden/karken/manifest.json", manifest) != 0) return -1;
    installer_log("[KARKEN] Installed profile: kstuff -> 1000ms -> bootstrapper (LZMA %u bytes)\n",
                  karken_bootstrapper_lzma_size);
    return 0;
}

/* Install the bundled unified autoloader (with a Payload Manager fallback)
 * under /data so the cached GOLDEN page can pass elfldr a local file:/ URI
 * and never needs raw.githubusercontent.com at handoff time. The common
 * writer validates the ELF and uses a temporary file + rename, so a power
 * loss cannot leave a half-written autoloader at the handoff path. */
static int write_embedded_autoload(void) {
    static const char dir[] = "/data/golden";
    static const char path[] = "/data/golden/autoload.elf";

    if (mkdir(dir, 0755) != 0 && errno != EEXIST) {
        installer_log("[WKALI] Could not create %s: errno=%d\n", dir, errno);
        return -1;
    }
    if (write_blob_file(path, embedded_autoload_data, embedded_autoload_size,
                        embedded_autoload_orig_size,
                        embedded_autoload_compressed) != 0) {
        installer_log("[WKALI] Failed validating/writing %s\n", path);
        return -1;
    }
    installer_log("[WKALI] Installed offline autoload payload: %s (%u bytes)\n",
                  path, embedded_autoload_orig_size);
    return 0;
}

static pid_t find_pid(const char *name) {
    int mib[4] = {1, 14, 8, 0};
    pid_t mypid = getpid();
    pid_t pid = -1;
    size_t buf_size;
    uint8_t *buf;

    if (sysctl(mib, 4, 0, &buf_size, 0, 0)) {
        installer_log("[WKALI] sysctl failed\n");
        return -1;
    }

    if (!(buf = malloc(buf_size))) {
        installer_log("[WKALI] malloc failed\n");
        return -1;
    }

    if (sysctl(mib, 4, buf, &buf_size, 0, 0)) {
        installer_log("[WKALI] sysctl failed\n");
        free(buf);
        return -1;
    }

    /* KERN_PROC_ALL scan — raw offsets into FreeBSD 12's struct kinfo_proc
     * as exposed by the PS5 kernel: ki_pid at offset 72, ki_tdname at 447
     * (matches the layout used by the ps5-payload-dev SDK's klib). These
     * are ABI-specific; re-check if the kernel struct ever changes. */
    for (uint8_t *ptr = buf; ptr < (buf + buf_size);) {
        int ki_structsize = *(int *)ptr;
        /* Never trust a kernel record size blindly. A malformed or truncated
         * sysctl buffer must not turn this diagnostic scan into an out-of-
         * bounds read. The name offset used below is 447 bytes. */
        if (ki_structsize < 448 ||
            (size_t)ki_structsize > (size_t)((buf + buf_size) - ptr)) {
            installer_log("[WKALI] Invalid process record size: %d\n", ki_structsize);
            break;
        }
        pid_t ki_pid = *(pid_t *)&ptr[72];
        char *ki_tdname = (char *)&ptr[447];

        ptr += ki_structsize;
        if (!strcmp(name, ki_tdname) && ki_pid != mypid) {
            pid = ki_pid;
        }
    }

    free(buf);
    return pid;
}

/* PS5 System Calls (Internal) */
extern int sceNetCtlInit();
extern int sceUserServiceInitialize(void *);
extern int sceUserServiceGetForegroundUser(int *);

__attribute__((used)) volatile const char wkali_version_sig[] =
    "WKALI_VER:" WKAL_FULL_VERSION;

int main(void) {
    struct MHD_Daemon *daemon;
    struct sockaddr_in bind_addr;
    pid_t pid;

    syscall(SYS_thr_set_name, -1, WKALI_THREAD_NAME);

    /* Kill previous installer instances */
    while ((pid = find_pid(WKALI_THREAD_NAME)) > 0) {
        if (kill(pid, SIGKILL)) {
            installer_log("[WKALI] kill failed\n");
            return EXIT_FAILURE;
        }
        sleep(1);
    }

    installer_log("[WKALI] WebKit Autoloader Installer v%s by PLK (built %s) starting on port %d...\n",
                   WKAL_FULL_VERSION, WKAL_BUILD_TIME, WKALI_PORT);

    /* Initialize PS5 System Services */
    int err;
    if ((err = sceNetCtlInit()) == 0) {
        installer_log("[WKALI] Network Controller initialized.\n");
    } else {
        installer_log("[WKALI] sceNetCtlInit failed: 0x%08X\n", err);
    }

    int user_prio = 256;
    if ((err = sceUserServiceInitialize(&user_prio)) == 0) {
        installer_log("[WKALI] User Service initialized.\n");
    } else {
        installer_log("[WKALI] sceUserServiceInitialize failed: 0x%08X\n", err);
    }

    /* Place the bundled autoloader/payload-manager ELF on internal storage
     * before the browser caches the page that references it. */
    if (write_embedded_autoload() != 0 || write_karken_profile() != 0) {
        installer_notify("GOLDEN v2: KARKEN profile setup failed");
        return 1;
    }

    /* The homescreen app is installed/updated only AFTER the browser has
     * finished caching (via the /install route), so a shortcut is never
     * created for a partial cache. Nothing app-related happens at startup. */
    signal(SIGPIPE, SIG_IGN);
    signal(SIGHUP, SIG_IGN);
    signal(SIGTERM, SIG_IGN);

    /* Explicitly bind the short-lived installer to loopback. MHD's default
     * bind behaviour is not the security boundary we want here: /install,
     * /exit and /clear-webkit-data are intentionally unauthenticated because
     * the page is local, so they must never be reachable from the LAN. */
    memset(&bind_addr, 0, sizeof(bind_addr));
    bind_addr.sin_family = AF_INET;
    bind_addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    bind_addr.sin_port = htons(WKALI_PORT);

    /* Start the MHD daemon using a thread pool to handle concurrent AppCache requests. */
    daemon = MHD_start_daemon(MHD_USE_INTERNAL_POLLING_THREAD | MHD_USE_DEBUG,
                              WKALI_PORT, NULL, NULL, &http_on_request,
                              NULL, 
                              MHD_OPTION_THREAD_POOL_SIZE, (unsigned int)8,
                              MHD_OPTION_SOCK_ADDR, (struct sockaddr *)&bind_addr,
                              MHD_OPTION_END);

    if (NULL == daemon) {
        installer_log("[WKALI] Failed to start HTTP daemon!\n");
        installer_notify("WebKit Autoloader Installer: Error\nHTTP server failed to start");
        return 1;
    }

    installer_log("[WKALI] Server running. Waiting for the browser to cache content...\n");

    /* Query foreground user ID to pass to the frontend URL so the UI can
     * display the exact /user/home/<userid>/webkit/shell/ path in prompts. */
    int uid = -1;
    char uid_param[32] = "";
    if (sceUserServiceGetForegroundUser(&uid) == 0 && uid > 0) {
        snprintf(uid_param, sizeof(uid_param), "&uid=%08x", (unsigned int)uid);
    }

    /* Launch the browser at a versioned URL so the old AppCache master entry
     * for "/" is never served from the previous install. */
    char browser_url[256];
    snprintf(browser_url, sizeof(browser_url),
             "http://127.0.0.1:%d/?v=%s%s", WKALI_PORT, WKAL_FULL_VERSION, uid_param);
    ps5_launch_browser(browser_url);

    /* Main loop — runs until /install succeeds (which also installs the
     * homescreen app) and sets http_keep_running to 0 */
    int webkit_clear_attempts = 0;

    while (atomic_load(&http_keep_running)) {
        /* Check if the frontend requested a WebKit data clear */
        if (atomic_load(&webkit_data_cleared)) {
            atomic_store(&webkit_data_cleared, 0);
            webkit_clear_attempts++;

            if (webkit_clear_attempts <= 1) {
                /* Give the HTTP response time to flush before re-launching */
                usleep(500000);
                installer_log("[WKALI] Re-launching browser after WebKit data clear (attempt %d)...\n",
                          webkit_clear_attempts);
                char retry_url[256];
                snprintf(retry_url, sizeof(retry_url),
                         "http://127.0.0.1:%d/?v=%s%s&retry=1",
                         WKALI_PORT, WKAL_FULL_VERSION, uid_param);
                ps5_launch_browser(retry_url);
            } else {
                installer_log("[WKALI] WebKit clear already attempted %d time(s), not re-launching.\n",
                          webkit_clear_attempts);
            }
        }
        usleep(100000); /* 100ms sleep */
    }

    if (atomic_load(&install_completed)) {
        installer_notify("WebKit Autoloader v%s cached successfully!", WKAL_FULL_VERSION);
    }
    installer_log_wakeup();

    /* Give the /logs thread half a second to wake up and flush the final logs 
     * over the network before we aggressively kill the MHD daemon and all sockets. */
    usleep(500000); 

    if (daemon)
        MHD_stop_daemon(daemon);

    sleep(1);

    return 0;
}
