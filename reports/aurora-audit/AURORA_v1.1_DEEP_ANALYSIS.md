# AURORA v1.1 — تحليل عميق متعدد الطبقات

## 1. ما هو مُحمَّل فعلاً في الـ Artifact النهائي [مؤكد]

### الملفات المُدرجة (من `build_elnino_page.py:REQUIRED_FILES`):
```
index.html, styles.css, project-logo.png, elfldr.elf
src/main.js, src/core.js
src/native/boot.fast.min.js
src/webkit/arw.js, src/webkit/fontranges-entry.js
src/firmware/supported.js, src/firmware/impl.js
```

### الملفات غير المُدرجة (UNSTAGED_FILES):
```
src/native/boot.fast.js      ← النسخة الكاملة للتطوير فقط
src/native/boot.original.js  ← نسخة أرشيفية
src/native/rop.js             ← helpers قديمة
src/native/call.js            ← helpers قديمة
src/userland.js               ← file_exists, dlsym, load_prx, إلخ
src/native/arena.js           ← malloc, alloc_string
src/hen_ready.js              ← diamond_file_exists
```

**نتيجة [مؤكد]**: `diamond_file_exists()` غير موجودة في الـ artifact.
الشرط `typeof diamond_file_exists === 'function'` يكون `false` دائماً.
كل كود الـ HEN/FPKG polling كان **dead code** في كل إصدار منذ إضافته.

## 2. Load Order [مؤكد]

```
index.html
  └→ main.js (entry point)
       └→ core.js (logger, beacons, SYSCALL table, native_syscall, timing)
       └→ supported.js (firmware list)
       └→ offsets/${FW}.js (per-firmware offsets)
       └→ calibration/${FW}.js (per-firmware calibration)
       └→ impl.js (firmware implementation details)
       └→ arw.js (ARW exploit, defines userland_done promise)
       └→ boot.fast.min.js (native boot: pivot, syscall setup, stage)
       └→ fontranges-entry.js (FontRanges exploit entry)
            └→ fontranges_main() → exploit chain → verdict()
```

## 3. Call Graph بعد Exploit [مؤكد]

```
fontranges_main()
  → (exploit chain runs ~2s)
  → verdict('OK') → resolve_userland({ok: true})
  → main() receives result
  → show_success()           ← "Jailbroken" banner
  → golden_stage('debug')
  → setTimeout(go, 500ms)    ← handoff delay
     → handoff_frame('http://127.0.0.1:9021/?uri=file:/data/golden/autoload.elf')
     → golden_run_finish('handoff')
     → diamond_poll_hen_ready()  ← logs "not available" and sets final status
```

## 4. الـ Handoff Frame [مؤكد]

الـ handoff يتم عبر iframe مخفي:
- `frame.src = 'http://127.0.0.1:9021/?uri=file:/data/golden/autoload.elf'`
- elfldr يستقبل الـ URI ويحمّل autoload.elf من التخزين الداخلي
- الـ iframe لا يعطي feedback — `onload` يعني فقط أن HTTP response وصل
- لا يوجد آلية لمعرفة حالة HEN/FPKG من داخل WebKit

## 5. سبب الـ Reload [تجريبي — مُستخرج من فيديو GOLDEN v3.2، وليس دليلاً على AURORA]

**ما نعرفه [مؤكد] من كود AURORA:**
- لا يوجد `location.reload()` أو `location.href = ...` في الكود (باستثناء `?topnav=1`)
- بعد أي reload، الصفحة تكتشف `golden_state_read()` → `duplicate: true` → تعرض handoff guard

**ما رُصد في فيديو GOLDEN v3.2 [تجريبي — قد لا ينطبق على AURORA]:**
- الـ reload يحصل ~14.7 ثانية بعد بدء الـ exploit (من تحليل فيديو GOLDEN)
- هذا رُصد على GOLDEN v3.2.0 (port 18183, Title ID GLDN00001) وليس على AURORA
- AURORA تستخدم هوية مختلفة (port 18185, Title ID AURA00001) وNOP patch — قد يختلف السلوك

**الفرضية [تجريبي]:**
- SceShellCore أو SceNKWebProcess قد يعيد تحميل الصفحة بعد تعديل kernel/shellcore
- يتطلب اختباراً فعلياً على PS5 مع AURORA v1.1 للتأكد

## 6. `native_syscall` متاح لكن `alloc_string` غير متاحة [مؤكد]

`core.js` يعرّف:
- `native_syscall(id, args)` — سطر 309
- `SYSCALL.open` (0x5), `SYSCALL.close` (0x6), `SYSCALL.stat` (0xBC)
- `O_RDONLY` (0x0)

لكن `alloc_string()` و `malloc()` معرّفتان فقط في `arena.js` (غير مُدرج).
بدونهما، لا يمكن تمرير مسار كسلسلة نصية إلى `open()` syscall.

**الحل المستقبلي [تجريبي]:** يمكن نظرياً كتابة `alloc_string` inline باستخدام
`stage_view` إذا كان لا يزال صالحاً بعد الـ exploit. يتطلب اختباراً على PS5.

## 7. الخدمات المكتشفة على PS5 [مؤكد]

| المنفذ | الوصف | البروتوكول | التصنيف |
|--------|--------|-----------|--------|
| 9021 | elfldr.elf | HTTP (يتوقع ELF upload) | [مؤكد] — استجابة HTTP مُثبتة |
| 9048 | غير معروف | ثنائي (يرسل 0x01) | [غير مثبت] — منفذ مفتوح فقط |
| 9090 | منفذ مفتوح (يرد HTTP) | HTTP | [غير مثبت] — منفذ مفتوح، service schema غير موثق من مصدر موثوق |

## 8. مقارنة GOLDEN / DIAMOND / AURORA

| الميزة | GOLDEN | DIAMOND v1.2 | AURORA v1.1 |
|--------|--------|-------------|-------------|
| Port | 18183 | 18184 | 18185 |
| Title ID | GLDN00001 | DMND00001 | AURA00001 |
| NOP patch | لا | لا | نعم [مؤكد] |
| Lifecycle logging | لا | لا | نعم [مؤكد] |
| HEN polling | dead code | dead code | صادق (يسجّل عدم التوفر) |
| Handoff guard | نعم | نعم | نعم |
| Version | v3.2.0 | v1.2 | v1.1.0 |

## 9. الـ Dead Code المُزال [مؤكد]

كل كود polling الذي يستدعي `diamond_file_exists()` كان dead code لأن:
1. `hen_ready.js` غير مُدرج في الـ artifact
2. `diamond_file_exists` غير معرّفة في أي ملف مُدرج
3. الشرط `typeof diamond_file_exists === 'function'` → `false` دائماً
4. الدالة كانت تخرج فوراً مع log message

**الإصلاح**: أعدنا كتابة `diamond_poll_hen_ready()` لتكون صادقة:
تسجّل أن الـ marker غير متاح، وتعرض الحالة الحقيقية بدلاً من التخمين.

## 10. التحسينات المُنفّذة في AURORA v1.1

1. **إزالة dead code polling** — لا تخمين بناءً على timeout أو HTTP response
2. **تسجيل صادق** — "hen_ready.js is not staged in artifact"
3. **حالة واضحة** — "Payloads sent — press PS button"
4. **Lifecycle diagnostics** — pagehide, visibilitychange, beforeunload, pageshow
5. **Phase tracking** — `__aurora_set_phase()` لتتبع مرحلة الـ exploit
6. **Version bump** — v1.1.0 في wkali.h و index.html
7. **NOP patch** — إزالة `handle_browser_app()` من autoload.elf (من v1.0)

## 11. ما لم يُنفّذ (يتطلب إثباتاً إضافياً)

| العنصر | السبب | التصنيف |
|--------|-------|---------|
| HTTP poll على 9090 | منفذ مفتوح فقط — لا service schema موثق | غير مثبت |
| HTTP poll على 9021 | لا يعطي حالة HEN، قد يتداخل مع elfldr | غير مثبت |
| Inline alloc_string | يتطلب اختبار stage_view بعد exploit | تجريبي |
| منع reload النظام | سلوك SceShellCore/kernel | غير مثبت |
| Port 9048 usage | بروتوكول غير معروف | غير مثبت |
