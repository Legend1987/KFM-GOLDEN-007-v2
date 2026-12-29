#include <stdint.h>
#include <stdio.h>
#include <unistd.h>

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
extern int sceSystemServiceGetAppIdOfRunningBigApp(void);
extern int sceSystemServiceKillApp(int app_id, int how, int reason,
                                   int core_dump);
extern int sceSystemServiceLaunchApp(const char *title_id, char **argv,
                                     app_launch_ctx_t *ctx);

/*
 * Safe first-stage proof of concept. It launches the already-installed
 * GOLDEN v3.2 tile only; it does not touch WebKit, kernel state, or HEN.
 */
int main(void) {
    const char *target_title_id = "GLDN00001";
    uint32_t user_id = 0;
    char *argv[] = { NULL };
    app_launch_ctx_t ctx = { 0 };

    printf("[diamonds-poc] starting ShellUI app launch test\n");
    int rc = sceUserServiceInitialize(0);
    if (rc < 0) {
        printf("[diamonds-poc] user service init failed: 0x%x\n", rc);
        return 1;
    }

    rc = sceUserServiceGetForegroundUser(&user_id);
    if (rc < 0) {
        printf("[diamonds-poc] foreground user failed: 0x%x\n", rc);
        sceUserServiceTerminate();
        return 2;
    }

    ctx.structsize = sizeof(ctx);
    ctx.user_id = user_id;

    int running_app = sceSystemServiceGetAppIdOfRunningBigApp();
    if (running_app > 0) {
        printf("[diamonds-poc] closing running big app %d\n", running_app);
        rc = sceSystemServiceKillApp(running_app, -1, 0, 0);
        if (rc < 0) {
            printf("[diamonds-poc] could not close running app: 0x%x\n", rc);
            sceUserServiceTerminate();
            return 3;
        }
        usleep(500000);
    }

    printf("[diamonds-poc] launching %s for user %u\n", target_title_id,
           user_id);
    rc = sceSystemServiceLaunchApp(target_title_id, argv, &ctx);
    printf("[diamonds-poc] launch result: 0x%x\n", rc);

    /* Give the service a moment to consume the request before terminating. */
    usleep(250000);
    sceUserServiceTerminate();
    return rc < 0 ? 4 : 0;
}
