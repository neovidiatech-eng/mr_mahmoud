# دليل التعديلات الجديدة للـ Frontend (Backend Updates)

الملف ده بيوضّح كل التعديلات اللي اتعملت في الـ Backend مؤخرًا، وإيه بالظبط اللي محتاج يتعدل أو يتراعي في الـ Frontend.

---

## 1. تسجيل الدخول — `POST /auth/sign-in`

### إيه اللي اتغير في الباك إند؟
* أسماء الحقول **متغيرتش**: لسه `{ username, password }`.
* حقل `username` بقى بيقبل **رقم هاتف صحيح أو بريد إلكتروني صحيح فقط** (مبيقبلش أي نص عشوائي).
* الباك إند بيبحث بالـ `email` (case-insensitive) لو القيمة فيها `@`، وبالـ `phone` لو رقم هاتف.

### المطلوب في الفرونت:
* تأكد إن الـ input بتاع تسجيل الدخول نوعه `type="text"` (مش `type="email"`).
* عدّل الـ label و الـ placeholder لـ **"رقم الهاتف أو البريد الإلكتروني"**.
* عدّل الـ validation في الفرونت عشان يقبل **بريد إلكتروني أو رقم هاتف**.
* **تنبيه:** رقم الهاتف وقت تسجيل الدخول لازم يطابق الصيغة اللي اتسجل بيها الطالب في `phone` (مثل `01012345678` بدون كود الدولة لو اتسجل كده).

### مثال Request:
```json
{
  "username": "01012345678",
  "password": "Password@123"
}
```
أو:
```json
{
  "username": "student@example.com",
  "password": "Password@123"
}
```

### رسائل خطأ مهمة:
* `400 VALID_EMAIL_OR_PHONE`: القيمة المدخلة ليست بريدًا إلكترونيًا أو رقم هاتف صحيح.
* `401 USER_NOT_CONFIRMED`: الحساب مسجل بس لسه قيد مراجعة/تفعيل الإدارة.

---

## 2. إنشاء وتعديل وتسجيل الطالب (`email` و `phone` اختياريين)

التغيير ده مطبّق على الـ Endpoints التالية:
* `POST /students/create` (الأدمن)
* `PATCH /students/update/:id` (الأدمن)
* `POST /auth/sign-up` (تسجيل الطالب بنفسه)
* `PATCH /student/profile/update-profile` (تحديث بروفايل الطالب)

### إيه اللي اتغير في الباك إند؟
* حقول **`email`** و **`phone`** و **`phone_code` / `codeCountry`** بقوا **اختياريين (`optional`)** ويقبلوا `null` أو `""` أو عدم إرسالهم نهائيًا.
* **الشرط الأساسي:** لازم الطالب يكون عنده **واحد منهم على الأقل (`phone` أو `email`)** عشان يقدر يعمل Login. لو الاتنين فاضيين أو مش مبعوتين بيرجع:
  * `400 EMAIL_OR_PHONE_REQUIRED`
* لو تم تعديل `phone` لرقم مستخدم بالفعل لحساب تاني بيرجع:
  * `400 PHONE_EXISTS`
* مسموح مسح `phone` (`null` أو `""`) في `updateStudent` و `update-profile` **فقط** لو للطالب `email` مسجل (وإلا يرجّع `400 EMAIL_OR_PHONE_REQUIRED`).
* في طلبات الاشتراك (`GET /subscription-requests`): البحث (`search`) بقى بيدور بالـ `phone` كمان بجانب الاسم والإيميل.

### المطلوب في الفرونت:
1. في فورم **إنشاء الطالب** (`/students/create`) وفورم **تسجيل الطالب** (`/auth/sign-up`):
   * شيل `required` من `email` ومن `phone` ومن `phone_code` / `codeCountry`.
   * أضف تحقق بسيط في الفورم إن **واحد على الأقل من (`email` أو `phone`)** يكون مكتوب قبل الإرسال.
   * مش مشكلة لو الـ FormData بعت الحقل الفاضي `""` أو `null` — الباك إند بيحوّله لـ `null` تلقائيًا.
2. في **الجداول وشاشات عرض بيانات الطالب والبروفايل**:
   * `student.user.email` و `student.user.phone` ممكن يرجعوا `null`.
   * استخدم optional chaining (`?.`) واعرض fallback مناسب مثل `-` بدل ما يحصل crash أو يظهر `null`.

---

## 3. شراء الكورسات — `POST /course-purchase-requests`

الـ Endpoint ده بيدعم حالتين: **طالب مسجل وعامل Login** أو **طالب جديد (Guest)**.

### الحالة الأولى: الطالب عامل Login (معاه `accessToken`)
* **Header:** `Authorization: Bearer <accessToken>`
* **Body (`multipart/form-data`):**
  * `courseId` (UUID) **أو** `courseIds` (مصفوفة UUIDs) — **مطلوب**.
  * `image` — صورة إيصال الدفع (اختياري في الـ API، يفضل رفعه في الـ UI).
  * `notes` — ملاحظات (اختياري).
  * **مش محتاج يبعت** `name` ولا `phone` ولا `email` ولا `password` (الباك إند بيسحب بيانات الطالب تلقائيًا من التوكن).

```javascript
const formData = new FormData();
formData.append("courseId", courseId);
if (receiptFile) formData.append("image", receiptFile);
if (notes) formData.append("notes", notes);

await axios.post("/course-purchase-requests", formData, {
  headers: { Authorization: `Bearer ${token}` },
});
```

### الحالة الثانية: طالب جديد / Guest (بدون Token)
* **بدون** `Authorization` header.
* **Body (`multipart/form-data`):**
  * **مطلوب:** `courseId` (أو `courseIds`)، `name`، `phone`، `password`.
  * **اختياري:** `confirmPassword` (لازم يطابق `password` لو اتبعت)، `email` (يقبل `""`/`null`)، `rankId`، `parentPhone`، `notes`، `image`.

### التعامل مع الردود والأخطاء في الفرونت (مهم جدًا):

| Status | `error.response.data.details` / السبب | المطلوب في الفرونت |
| :---: | :--- | :--- |
| `400` | `details.code === "EMAIL_OR_PHONE_ALREADY_REGISTERED_PLEASE_LOGIN"` و **`details.isPendingApproval === false`** | الحساب مسجل ومتفعّل بالفعل ← اعرض رسالة *"لديك حساب بالفعل، سجل دخولك أولاً"* وحوّل الطالب لصفحة الـ **Login** (ويكمل الشراء بعدها بالتوكن). |
| `400` | `details.code === "EMAIL_OR_PHONE_ALREADY_REGISTERED_PLEASE_LOGIN"` و **`details.isPendingApproval === true`** | الحساب مسجل بالفعل بس أول طلب لسه قيد مراجعة الإدارة ← اعرض رسالة *"حسابك مسجل وقيد المراجعة، يرجى انتظار التفعيل ثم تسجيل الدخول"* (**متحولوش** للـ Login لأنه لسه مش متفعل). |
| `401` | `details.code === "UNAUTHORIZED_INVALID_TOKEN"` (`details.requiresLogin === true`) | التوكن منتهي أو غير صالح ← اعمل `POST /auth/refresh` أو امسح التوكن وحوّله لصفحة الـ **Login**. |
| `400` | `COURSE_ALREADY_PURCHASED` | الطالب يملك الكورس بالفعل. |
| `400` | `COURSE_PURCHASE_REQUEST_EXISTS` | يوجد طلب معلق (`pending`) لنفس الكورس بالفعل. |
| `404` | `COURSE_NOT_FOUND` | الكورس غير موجود (ولن يتم إنشاء حساب Guest). |
| `403` | `STUDENT_NOT_FOUND` | المستخدم الحالي أدمن أو مدرس وليس طالبًا. |

---

## 4. الحصص المجدولة مع Jitsi (`Schedules`)

### إيه اللي اتغير في الباك إند؟
1. **إنشاء وتعديل الحصص (`POST /schedules/create-one`، `POST /schedules/create-recurring`، `PATCH /schedules/:id`):**
   * حقول **`platform`** و **`link`** و **`teacherId`** و **`courseId`** بقوا **اختياريين** (يقبلوا `""` أو `null` أو حذفهم من الـ body).
   * السيستم تلقائيًا بيحفظ `platform: "jitsi"` وبيولّد `roomName` فريد بـ lowercase (`schedule-<timestamp>-<hex>`) لكل حصة.
   * *(ملاحظة: لو أي شاشة قديمة لسه بتبعت `platform` أو `link` أو `teacherId` أو `courseId` مش هتتكسر).*
2. **الانضمام للحصة (`POST /schedules/:id/join`):**
   * بقى بيرجّع **Jitsi JWT Token** و **`roomName`** في الـ response (نفس شكل `liveSession`):
     ```json
     {
       "message": "Joined session successfully",
       "status": 200,
       "data": {
         "token": "<JITSI_JWT_TOKEN>",
         "roomName": "schedule-..."
       }
     }
     ```
   * حتى الحصص القديمة اللي اتعملت قبل التعديل بيتولّدلها `roomName` تلقائيًا لحظة الدخول.
   * بيتحقق إن الطالب أو المدرس فعلاً تابعين للحصة (`403 UNAUTHORIZED` لو مش تابعين لها).
3. **داشبورد الطالب (`GET /student/dashboard`):**
   * أوبجيكت `nextSchedule` بقى راجع فيه **`roomName`** بجانب باقي الحقول.

### المطلوب في الفرونت:
* في فورم **إنشاء/تعديل الحصة المجدولة**: تقدر تشيل حقول اختيار المنصة (`platform`) ورابط الاجتماع (`link`)، وكمان `teacherId` و`courseId` بقوا اختياريين لو مش محتاج تبعتهم وقت الإنشاء.
* في **عرض الحصص**: استخدم optional chaining (`schedule.teacher?.user?.name`, `schedule.course?.title_ar`) لأن `teacher` و`course` ممكن يرجعوا `null`.
* عند الضغط على **دخول الحصة** (`POST /schedules/:id/join`): استلم `data.token` و `data.roomName` وافتح بيهم غرفة Jitsi بنفس الطريقة المستخدمة في `liveSession`.

---

## Checklist سريع للـ Frontend
- [ ] **Login (`/auth/sign-in`):** تغيير `type` إلى `text` وتقبل إيميل أو رقم هاتف في الـ validation والـ UI.
- [ ] **Create Student / Sign Up:** جعل `email` و `phone` و `phone_code`/`codeCountry` اختياريين مع اشتراط إدخال `email` أو `phone` على الأقل.
- [ ] **عرض بيانات الطلاب:** التعامل بأمان مع `user.email === null` و `user.phone === null`.
- [ ] **شراء الكورس (Logged-in):** إرسال `Bearer token` + `courseId`/`courseIds` + `image` فقط بدون حقول الاسم/الرقم/الباسورد.
- [ ] **شراء الكورس (Guest Error Handling):** معالجة `details.code === "EMAIL_OR_PHONE_ALREADY_REGISTERED_PLEASE_LOGIN"` (والتفريق بـ `details.isPendingApproval`) ومعالجة `401 UNAUTHORIZED_INVALID_TOKEN`.
- [ ] **Schedules:** إزالة إجبارية `platform` و `link` و `teacherId` و `courseId` من الفورم، التعامل بأمان مع `schedule.teacher === null` و`schedule.course === null` في العرض، وفتح غرفة Jitsi باستخدام `{ token, roomName }` الراجع من `POST /schedules/:id/join`.
