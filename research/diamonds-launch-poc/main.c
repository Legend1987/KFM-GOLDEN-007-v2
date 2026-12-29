#include <stdint.h>
#include <stdio.h>
#include <stdarg.h>
#include <string.h>
#include <unistd.h>

#include <ps5/kernel.h>

extern int sceKernelLoadStartModule(const char *path, size_t args,
                                    const void *argp, uint32_t flags,
                                    const void *opt, int *result);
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
    printf("[diamonds-poc] %s\n", req.message);
    fflush(stdout);
    sceKernelSendNotificationRequest(0, &req, sizeof(req), 0);
}

/*
 * Safe launcher proof of concept. It uses LncUtil's title launcher for the
 * already-installed DIAMOND tile. It does not touch WebKit, kernel state, or
 * HEN.
 */
int main(void) {
    const char *target_title_id = "DMND00001";

    note("DIAMOND launch diagnostic starting");
    const char *module_paths[] = {
        "/system_ex/common_ex/lib/libSceLncUtil.sprx",
        "/system_ex/common/lib/libSceLncUtil.sprx",
        "/system/common/lib/libSceLncUtil.sprx",
    };
    int module = -1;
    const char *loaded_path = NULL;
    for (size_t i = 0; i < sizeof(module_paths) / sizeof(module_paths[0]); i++) {
        module = sceKernelLoadStartModule(module_paths[i], 0, NULL, 0,
                                          NULL, NULL);
        if (module >= 0) {
            loaded_path = module_paths[i];
            break;
        }
    }
    if (module < 0) {
        note("LncUtil module not found; last=0x%x", module);
        return 4;
    }
    note("LncUtil loaded: %s", loaded_path);

    int (*launch_app)(const char *) = (void *)kernel_dynlib_dlsym(
        -1, (uint32_t)module, "sceLncUtilLaunchApp");
    if (!launch_app) {
        note("LncUtil launch symbol unavailable");
        return 5;
    }

    note("Launching %s via LncUtil", target_title_id);
    int rc = launch_app(target_title_id);
    note("LncUtil result: 0x%x", rc);

    /* Give the service a moment to consume the request before terminating. */
    usleep(1000000);
    return rc < 0 ? 6 : 0;
}
