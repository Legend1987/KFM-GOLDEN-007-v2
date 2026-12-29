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
        "/system/common/lib/libSceSystemService.sprx",
        "/system_ex/common_ex/lib/libSceSystemService.sprx",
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

    int (*lnc_initialize)(void) = (void *)kernel_dynlib_dlsym(
        -1, (uint32_t)module, "sceLncUtilInitialize");
    int (*launch_app)(const char *, const char **, void *) = (void *)
        kernel_dynlib_dlsym(-1, (uint32_t)module, "sceLncUtilLaunchApp");
    int (*set_focus)(int, int) = (void *)kernel_dynlib_dlsym(
        -1, (uint32_t)module, "sceLncUtilSetAppFocus");
    int (*user_initialize)(void *) = (void *)kernel_dynlib_dlsym(
        -1, (uint32_t)module, "sceUserServiceInitialize");
    int (*get_foreground_user)(int *) = (void *)kernel_dynlib_dlsym(
        -1, (uint32_t)module, "sceUserServiceGetForegroundUser");
    void (*user_terminate)(void) = (void *)kernel_dynlib_dlsym(
        -1, (uint32_t)module, "sceUserServiceTerminate");
    if (!lnc_initialize || !launch_app || !user_initialize ||
        !get_foreground_user || !user_terminate) {
        note("LncUtil symbols unavailable");
        return 5;
    }

    int user_priority = 700;
    int user_rc = user_initialize(&user_priority);
    if (user_rc < 0) {
        note("User service init failed: 0x%x", user_rc);
        return 6;
    }
    int user_id = 0;
    user_rc = get_foreground_user(&user_id);
    if (user_rc < 0) {
        note("Foreground user failed: 0x%x", user_rc);
        user_terminate();
        return 7;
    }

    typedef struct lnc_app_param {
        uint32_t size;
        uint32_t user_id;
        uint32_t app_opt;
        uint64_t crash_report;
        uint32_t check_flag;
    } lnc_app_param_t;
    lnc_app_param_t param = { sizeof(param), (uint32_t)user_id, 0, 0, 0 };

    int rc = lnc_initialize();
    note("LncUtil init: 0x%x", rc);
    if (rc < 0) {
        user_terminate();
        return 8;
    }

    note("Launching %s via LncUtil", target_title_id);
    rc = launch_app(target_title_id, NULL, &param);
    note("LncUtil result: 0x%x", rc);
    if (rc >= 0 && set_focus) {
        int focus_rc = set_focus(rc, 0);
        note("LncUtil focus: 0x%x", focus_rc);
    }

    /* Give the service a moment to consume the request before terminating. */
    usleep(1000000);
    user_terminate();
    return rc < 0 ? 9 : 0;
}
