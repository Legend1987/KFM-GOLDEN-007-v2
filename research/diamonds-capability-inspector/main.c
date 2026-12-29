#include <stdint.h>
#include <stdio.h>
#include <stdarg.h>
#include <string.h>
#include <unistd.h>
#include <time.h>

#include <ps5/kernel.h>

typedef struct notify_request {
    char unused[45];
    char message[3075];
} notify_request_t;

extern int sceKernelSendNotificationRequest(int device,
                                            notify_request_t *request,
                                            size_t size, int unused);

static void note(const char *fmt, ...) {
    notify_request_t req = {0};
    va_list args;
    va_start(args, fmt);
    vsnprintf(req.message, sizeof(req.message), fmt, args);
    va_end(args);
    printf("[diamonds-inspector] %s\n", req.message);
    fflush(stdout);
    sceKernelSendNotificationRequest(0, &req, sizeof(req), 0);
}

static void probe_path(const char *label, const char *path) {
    int present = access(path, F_OK) == 0;
    note("%s: %s", label, present ? "present" : "absent");
}

int main(void) {
    struct timespec start = {0};
    struct timespec end = {0};
    clock_gettime(CLOCK_MONOTONIC, &start);

    note("DIAMOND targeted capability audit");
    note("read-only mode; no module loading or system writes");

    /* Launcher/service capabilities: presence only, not execution. */
    probe_path("SystemService", "/system/common/lib/libSceSystemService.sprx");
    probe_path("SystemServiceEx", "/system_ex/common_ex/lib/libSceSystemService.sprx");
    probe_path("ShellUI", "/system/common/lib/libSceShellUI.sprx");
    probe_path("UserService", "/system/common/lib/libSceUserService.sprx");

    /* Existing project state used by a fast, deterministic launcher. */
    probe_path("DIAMOND state", "/data/diamond");
    probe_path("GOLDEN state", "/data/golden");
    probe_path("KARKEN state", "/data/golden/karken");
    probe_path("autoload config", "/data/ps5_autoloader/autoload.txt");
    probe_path("elfldr marker", "/data/elfldr");

    clock_gettime(CLOCK_MONOTONIC, &end);
    uint64_t elapsed_us =
        (uint64_t)(end.tv_sec - start.tv_sec) * 1000000ULL +
        (uint64_t)(end.tv_nsec - start.tv_nsec) / 1000ULL;
    note("audit complete: %llu us", (unsigned long long)elapsed_us);
    return 0;
}
