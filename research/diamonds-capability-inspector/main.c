#include <stdint.h>
#include <stdio.h>
#include <stdarg.h>
#include <string.h>
#include <unistd.h>
#include <time.h>
#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <dirent.h>

#include <ps5/kernel.h>

typedef struct notify_request {
    char unused[45];
    char message[3075];
} notify_request_t;

static char summary[3075];
static size_t summary_used;

extern int sceKernelSendNotificationRequest(int device,
                                            notify_request_t *request,
                                            size_t size, int unused);

static void note(const char *fmt, ...) {
    char line[512];
    va_list args;
    va_start(args, fmt);
    vsnprintf(line, sizeof(line), fmt, args);
    va_end(args);
    size_t line_len = strlen(line);
    if (summary_used < sizeof(summary) - 1) {
        size_t room = sizeof(summary) - 1 - summary_used;
        size_t copy_len = line_len < room ? line_len : room;
        memcpy(summary + summary_used, line, copy_len);
        summary_used += copy_len;
        if (summary_used < sizeof(summary) - 1) summary[summary_used++] = '\n';
        summary[summary_used] = '\0';
    }
    printf("[diamonds-inspector] %s\n", line);
    fflush(stdout);
}

static void show_summary(void) {
    notify_request_t req = {0};
    strncpy(req.message, summary, sizeof(req.message) - 1);
    sceKernelSendNotificationRequest(0, &req, sizeof(req), 0);
}

static void probe_path(const char *label, const char *path) {
    int present = access(path, F_OK) == 0;
    note("%s: %s", label, present ? "present" : "absent");
}

static void probe_title_paths(void) {
    /* Known metadata/data roots only; no recursive scan is performed. */
    const struct {
        const char *label;
        const char *path;
    } candidates[] = {
        {"Title root", "/user/app/DMND00001"},
        {"Title metadata", "/system_data/priv/appmeta/DMND00001"},
        {"Title package metadata", "/system_data/priv/appmeta/pkg/DMND00001"},
        {"Title data", "/data/DMND00001"},
        {"Diamond data", "/data/diamond"},
        {"Diamond state", "/data/diamond/state"},
    };
    for (size_t i = 0; i < sizeof(candidates) / sizeof(candidates[0]); i++)
        probe_path(candidates[i].label, candidates[i].path);
}

static void inspect_title_root(void) {
    DIR *dir = opendir("/user/app/DMND00001");
    if (!dir) {
        note("Title root listing: unavailable");
        return;
    }
    note("Title root listing: begin");
    struct dirent *entry;
    int count = 0;
    while ((entry = readdir(dir)) != NULL && count < 24) {
        if (entry->d_name[0] == '.') continue;
        note("Title item: %s", entry->d_name);
        count++;
    }
    closedir(dir);
    note("Title root listing: %d item(s)", count);
}

static void inspect_known_title_files(void) {
    const struct {
        const char *label;
        const char *path;
    } files[] = {
        {"root eboot", "/user/app/DMND00001/eboot.bin"},
        {"root param", "/user/app/DMND00001/param.sfo"},
        {"sce_sys param", "/user/app/DMND00001/sce_sys/param.sfo"},
        {"sce_sys icon", "/user/app/DMND00001/sce_sys/icon0.png"},
        {"sce_sys pic", "/user/app/DMND00001/sce_sys/pic0.png"},
        {"app eboot", "/user/app/DMND00001/app/eboot.bin"},
        {"common eboot", "/user/app/DMND00001/common/eboot.bin"},
        {"module eboot", "/user/app/DMND00001/sce_module/eboot.bin"},
    };
    for (size_t i = 0; i < sizeof(files) / sizeof(files[0]); i++)
        probe_path(files[i].label, files[i].path);
}

static void inspect_dir(const char *label, const char *path) {
    DIR *dir = opendir(path);
    if (!dir) {
        note("%s listing: unavailable", label);
        return;
    }
    int count = 0;
    struct dirent *entry;
    while ((entry = readdir(dir)) != NULL && count < 32) {
        if (entry->d_name[0] == '.') continue;
        note("%s item: %s", label, entry->d_name);
        count++;
    }
    closedir(dir);
    note("%s listing: %d item(s)", label, count);
}

static size_t append_report(char *out, size_t cap, size_t used,
                            const char *label, const char *path) {
    if (used >= cap) return used;
    int present = access(path, F_OK) == 0;
    int n = snprintf(out + used, cap - used, "%s=%s\n", label,
                     present ? "present" : "absent");
    return n > 0 ? used + (size_t)n : used;
}

static void send_report(const char *report, size_t len) {
    int sock = socket(AF_INET, SOCK_STREAM, 0);
    if (sock < 0) {
        note("report channel: socket failed");
        return;
    }
    struct sockaddr_in addr = {0};
    addr.sin_family = AF_INET;
    addr.sin_port = htons(9091);
    addr.sin_addr.s_addr = inet_addr("192.168.130.153");
    if (connect(sock, (struct sockaddr *)&addr, sizeof(addr)) < 0) {
        close(sock);
        note("report channel: PC listener unavailable");
        return;
    }
    size_t sent_total = 0;
    while (sent_total < len) {
        ssize_t sent = send(sock, report + sent_total, len - sent_total, 0);
        if (sent <= 0) break;
        sent_total += (size_t)sent;
    }
    close(sock);
    note("report channel: sent %llu/%llu bytes",
         (unsigned long long)sent_total, (unsigned long long)len);
}

int main(void) {
    struct timespec start = {0};
    struct timespec end = {0};
    clock_gettime(CLOCK_MONOTONIC, &start);

    note("DIAMOND targeted capability audit");
    note("read-only mode; no module loading or system writes");

    char report[2048] = "DIAMOND targeted capability audit\n";
    size_t report_len = strlen(report);

    /* Launcher/service capabilities: presence only, not execution. */
    probe_path("SystemService", "/system/common/lib/libSceSystemService.sprx");
    report_len = append_report(report, sizeof(report), report_len,
                               "SystemService", "/system/common/lib/libSceSystemService.sprx");
    probe_path("SystemServiceEx", "/system_ex/common_ex/lib/libSceSystemService.sprx");
    report_len = append_report(report, sizeof(report), report_len,
                               "SystemServiceEx", "/system_ex/common_ex/lib/libSceSystemService.sprx");
    probe_path("ShellUI", "/system/common/lib/libSceShellUI.sprx");
    report_len = append_report(report, sizeof(report), report_len,
                               "ShellUI", "/system/common/lib/libSceShellUI.sprx");
    probe_path("UserService", "/system/common/lib/libSceUserService.sprx");
    report_len = append_report(report, sizeof(report), report_len,
                               "UserService", "/system/common/lib/libSceUserService.sprx");

    /* Existing project state used by a fast, deterministic launcher. */
    probe_path("DIAMOND state", "/data/diamond");
    report_len = append_report(report, sizeof(report), report_len,
                               "DIAMOND", "/data/diamond");
    probe_path("GOLDEN state", "/data/golden");
    report_len = append_report(report, sizeof(report), report_len,
                               "GOLDEN", "/data/golden");
    probe_path("KARKEN state", "/data/golden/karken");
    report_len = append_report(report, sizeof(report), report_len,
                               "KARKEN", "/data/golden/karken");
    probe_path("autoload config", "/data/ps5_autoloader/autoload.txt");
    report_len = append_report(report, sizeof(report), report_len,
                               "autoload", "/data/ps5_autoloader/autoload.txt");
    probe_path("elfldr marker", "/data/elfldr");
    report_len = append_report(report, sizeof(report), report_len,
                               "elfldr", "/data/elfldr");

    note("Checking DIAMOND installation paths");
    probe_title_paths();
    inspect_title_root();
    inspect_known_title_files();
    inspect_dir("sce_sys", "/user/app/DMND00001/sce_sys");

    clock_gettime(CLOCK_MONOTONIC, &end);
    uint64_t elapsed_us =
        (uint64_t)(end.tv_sec - start.tv_sec) * 1000000ULL +
        (uint64_t)(end.tv_nsec - start.tv_nsec) / 1000ULL;
    note("audit complete: %llu us", (unsigned long long)elapsed_us);
    send_report(report, report_len < sizeof(report) ? report_len : sizeof(report));
    show_summary();
    return 0;
}
