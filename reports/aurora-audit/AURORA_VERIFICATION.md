# AURORA v1.0 — Pre-Delivery Verification Report

## 1. NOP Patch Targets ONLY the Correct Call Instruction

### Verification Method
Scanned the ENTIRE .text section (0x84d0 bytes / 33,744 bytes) for 6-byte NOP sequences (`90 90 90 90 90 90`).

### Result
**Exactly ONE 6-NOP block** found in the entire binary:
- **Location**: vaddr 0x0031, file offset 0x4031
- **Original bytes**: `67 E8 C4 0F 00 00` (address-prefixed CALL rel32 to handle_browser_app at 0x0FFB)
- **Patched bytes**: `90 90 90 90 90 90` (NOP × 6)

### Surrounding Code (untouched)
```
Before: 3B FF 15 1F E6 00 00  (normal instructions)
After:  67 E8 F7 09 00 00     (CALL kill_entry_app — ACTIVE)
```

**No other bytes in the binary were modified.** File size unchanged at 2,961,104 bytes.

---

## 2. WebKit Does NOT Close Early

The ONLY browser-close mechanism in autoload.elf is `handle_browser_app()`, which calls:
```c
sceShellUIUtilLaunchByUri("pshomeui:navigateToHome?bootCondition=psButton")
```

This call has been NOP'd out. There is NO other code path in the binary that navigates WebKit away or terminates `SceNKWebProcess`.

**WebKit stays open** during the entire payload loading sequence.

---

## 3. kstuff, bootstrapper, HEN, FPKG Complete Normally

Patched call chain in main():

| # | vaddr | Function | Status | Identification |
|---|-------|----------|--------|----------------|
| ~~1~~ | ~~0x31~~ | ~~handle_browser_app()~~ | **REMOVED** | NOP'd |
| 1 | 0x37 | kill_entry_app() | **ACTIVE** | "eboot.bin", "kill_entry_app:" |
| 2 | 0x3d | kill_disc_player() | **ACTIVE** | "kill_disc_player:" |
| 3 | 0x43 | wait_for_elfldr() | **ACTIVE** | "Waiting for elfldr on port" |
| 4 | 0x206 | launch_elf_from_memory() | **ACTIVE** | "Launching ELF from memory" |
| 5 | 0x510 | launch_elf_from_file() | **ACTIVE** | "Launching ELF from file" |

**[مؤكد من disassembly]** Payload chain محفوظة بنيوياً: جميع استدعاءات payload loading
(launch_elf_from_memory, launch_elf_from_file, wait_for_elfldr) موجودة ونشطة
في البايناري المُعدَّل. التعديل الوحيد هو إزالة handle_browser_app().

**[غير مثبت سلوكياً]** اكتمال kstuff/bootstrapper/HEN/FPKG يحتاج اختبار فعلي على PS5.
الحفاظ البنيوي لا يضمن عدم وجود تأثيرات جانبية من بقاء WebKit في الذاكرة.

---

## 4. Toolbox / ShellUI [تجريبي — يحتاج اختبار PS5 فعلي]

### تحليل بنيوي [مؤكد من disassembly]
- `handle_browser_app()` كانت تستدعي `sceShellUIUtilLaunchByUri` فقط للانتقال إلى HOME
- إزالتها تعني: WebKit يبقى يعمل، المستخدم يبقى في المتصفح
- لم يتم تعديل أي كود آخر يتعلق بـ ShellUI أو Toolbox

### مخاطر محتملة [تجريبي — يحتاج اختبار PS5 فعلي]
- **Toolbox** (AniketosHEN): يُطلَق من bootstrapper كعملية مستقلة — نظرياً لا يعتمد على حالة المتصفح، لكن **لم يُختبَر مع WebKit مفتوح**
- **ShellUI**: يفترض أن يبقى متاحاً عبر زر PS — **لم يُختبَر**
- **ShellMenu** (Kabuki): overlay أصلي — نظرياً مستقل — **لم يُختبَر**
- **WebKit memory**: بقاء SceNKWebProcess يستهلك ذاكرة إضافية — قد يؤثر على استقرار payload إذا كانت الذاكرة محدودة

### التصنيف النهائي
**لا يمكن تأكيد سلامة Toolbox/ShellUI إلا باختبار PS5 فعلي.**
البنية محفوظة ولكن السلوك الفعلي تجريبي.

---

## 5. Version Naming: AURORA v1.0.0

| Field | Value | Purpose |
|-------|-------|---------|
| `WKAL_VERSION` | `"1.0.0"` | Internal WebKit autoloader content version |
| `BUILD_VERSION` | `1.0.0` | CI/release version shown on PS5 page |
| Branch | `aurora-v1.0` | Git branch |
| CI artifact | `aurora-v1.0.0` | GitHub Actions artifact name |
| Title ID | `DMND00001` | Replaces DIAMOND on PS5 (same slot) |
| Port | `18184` | Same as DIAMOND (seamless replacement) |

All version references unified to **AURORA v1.0.0**.

---

## 6. Artifact, SHA-256, CI Log

### SHA-256 Hashes
| File | SHA-256 |
|------|---------|
| payloads/autoload.elf (BEFORE patch) | `33a76cb08647876d16524e0bae8253b90e507b45f159bb41dd7e894885851529` |
| payloads/autoload.elf (AFTER patch) | `1b74ec9ac86fc0bbbac4e35057aaabb01d66790e6ea0972f8f23df7bf1dbc7a7` |
| installer.elf | _(pending CI build)_ |

### CI
- Workflow: `.github/workflows/build-aurora.yml`
- Branch: `aurora-v1.0`
- Commits: `ec7a907`, `10fa8ec`, `a161d6f`
- Run status: _(pending)_

### Rollback to DIAMOND v1.2
```bash
git checkout diamond-v1.2 -- payloads/autoload.elf
make test  # will FAIL the call-order assertion (expected)
```
Or switch to `diamond-v1.2` branch entirely for a clean DIAMOND build.
