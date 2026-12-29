#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>

#include <ps5/kernel.h>

typedef struct app_launch_ctx {
    uint32_t structsize;
    uint32_t user_id;
    uint32_t app_opt;
    uint64_t crash_report;
    uint32_t check_flag;
} app_launch_ctx_t;

extern int sceUserServiceInitialize(void *priority);
extern int sceUserServiceGetForegroundUser(uint32_t *user_id);
extern void sceUserServiceTerminate(void);
typedef struct shellui_uri_param {
    uint32_t size;
    uint32_t user_id;
} shellui_uri_param_t;

extern int sceKernelLoadStartModule(const char *path, size_t args,
                                    const void *argp, uint32_t flags,
                                    const void *opt, int *result);
extern int sceUserServiceGetInitialUser(int *user_id);

/*
 * Safe second-stage proof of concept. It asks ShellUI to play the already-
 * installed GOLDEN v3.2 tile through the system deep-link service. It does
 * not touch WebKit, kernel state, or HEN.
 */
int main(void) {
    const char *uri = "psgm:play?id=GLDN00001";
    shellui_uri_param_t param = { 0 };

    printf("[diamonds-poc] starting ShellUI app launch test\n");
    int rc = sceUserServiceInitialize(0);
    if (rc < 0) {
        printf("[diamonds-poc] user service init failed: 0x%x\n", rc);
        return 1;
    }

    int user_id = 0;
    rc = sceUserServiceGetForegroundUser(&user_id);
    if (rc < 0) {
        printf("[diamonds-poc] foreground user failed: 0x%x\n", rc);
        sceUserServiceTerminate();
        return 2;
    }

    if (user_id == 0 || user_id == -1) {
        rc = sceUserServiceGetInitialUser(&user_id);
        if (rc < 0) {
            printf("[diamonds-poc] initial user failed: 0x%x\n", rc);
            sceUserServiceTerminate();
            return 3;
        }
    }

    int module = sceKernelLoadStartModule(
        "/system_ex/common_ex/lib/libSceShellUIUtil.sprx", 0, NULL, 0,
        NULL, NULL);
    if (module < 0) {
        printf("[diamonds-poc] ShellUIUtil module failed: 0x%x\n", module);
        sceUserServiceTerminate();
        return 4;
    }

    int (*shellui_init)(void) = (void *)kernel_dynlib_dlsym(
        -1, (uint32_t)module, "sceShellUIUtilInitialize");
    int (*launch_by_uri)(const char *, shellui_uri_param_t *) = (void *)
        kernel_dynlib_dlsym(-1, (uint32_t)module, "sceShellUIUtilLaunchByUri");
    if (!shellui_init || !launch_by_uri) {
        printf("[diamonds-poc] ShellUIUtil symbols unavailable\n");
        sceUserServiceTerminate();
        return 5;
    }

    param.size = sizeof(param);
    param.user_id = (uint32_t)user_id;
    rc = shellui_init();
    printf("[diamonds-poc] ShellUI init: 0x%x\n", rc);
    rc = launch_by_uri(uri, &param);
    printf("[diamonds-poc] URI launch %s result: 0x%x\n", uri, rc);

    /* Give the service a moment to consume the request before terminating. */
    usleep(250000);
    sceUserServiceTerminate();
    return rc < 0 ? 6 : 0;
}
