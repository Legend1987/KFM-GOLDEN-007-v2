/* Read-only HEN readiness bridge used by DIAMOND.
 * It deliberately exposes only existence checks for fixed, trusted paths. */
function diamond_file_exists(path) {
  return with_arena(() => {
    const allowed = [
      '/system_tmp/onionhen/ready/bootstrap_done',
      '/system_tmp/onionhen/boot_session',
    ];
    if (allowed.indexOf(path) === -1) return false;
    const name = alloc_string(path);
    const fd = native_syscall(SYSCALL.open, [name, O_RDONLY]);
    if (fd < 0n) return false;
    native_syscall(SYSCALL.close, [fd]);
    return true;
  });
}
