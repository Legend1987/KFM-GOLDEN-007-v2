#include <stdint.h>
#include <stdio.h>
#include <unistd.h>

#include <ps5/kernel.h>

extern int sceKernelLoadStartModule(const char *path, size_t args,
                                    const void *argp, uint32_t flags,
                                    const void *opt, int *result);

/*
 * Safe launcher proof of concept. It uses LncUtil's title launcher for the
 * already-installed DIAMOND tile. It does not touch WebKit, kernel state, or
 * HEN.
 */
int main(void) {
    const char *target_title_id = "DMND00001";

    printf("[diamonds-poc] starting ShellUI app launch test\n");
    int module = sceKernelLoadStartModule(
        "/system_ex/common_ex/lib/libSceLncUtil.sprx", 0, NULL, 0,
        NULL, NULL);
    if (module < 0) {
        printf("[diamonds-poc] LncUtil module failed: 0x%x\n", module);
        return 4;
    }

    int (*launch_app)(const char *) = (void *)kernel_dynlib_dlsym(
        -1, (uint32_t)module, "sceLncUtilLaunchApp");
    if (!launch_app) {
        printf("[diamonds-poc] LncUtil launch symbol unavailable\n");
        return 5;
    }

    printf("[diamonds-poc] launching %s via LncUtil\n", target_title_id);
    int rc = launch_app(target_title_id);
    printf("[diamonds-poc] LncUtil launch result: 0x%x\n", rc);

    /* Give the service a moment to consume the request before terminating. */
    usleep(250000);
    sceUserServiceTerminate();
    return rc < 0 ? 6 : 0;
}
