import { googleVerify } from "../../Utils/GoogleClient/index.js";
import sendEmailEvent from "../../Utils/Mailer/sendEmailEvent.js";
import { redis } from "../../Utils/Radis/Connection.js";
import * as db from "../../database/dbService.js";
import { DEFAULT_TIMEZONE } from "../../Utils/Date/time.js";

import {
  asyncHandler,
  successResponse,
  errorResponse,
} from "../../Utils/Response.js";
import {
  compare,
  decryptText,
  encryptText,
  hash,
} from "../../Utils/Security/index.js";
import { generateOtp } from "../../Utils/Security/otp.js";
import { sendSMS } from "../../Utils/SMS/SendSMS.js";
import { generateToken, verifyToken } from "../../Utils/Token/token.js";
import { resolveStudentAge } from "../../Utils/Helpers.js";
import { nanoid } from "nanoid";
import { notifyAdmins } from "../Notifications/notifications.service.js";

/* -------------------------------------------------------------------------- */
/*                                SIGN IN AND SIGN UP                           */
/* -------------------------------------------------------------------------- */
export const register = asyncHandler(async (req, res, next) => {
  const {
    name,
    email,
    password,
    phone,
    codeCountry = "20",
    plan_id,
    age: submittedAge,
    birth_date,
    gender,
    country,
    parentNumber,
    rankId,
    stageId,
  } = req.body;

  const trimmedPhone = phone?.trim() || null;
  const trimmedEmail = email?.trim() || null;
  const trimmedCodeCountry = codeCountry?.trim() || null;

  if (!trimmedPhone && !trimmedEmail) {
    return errorResponse({
      req,
      next,
      message: "EMAIL_OR_PHONE_REQUIRED",
      status: 400,
    });
  }

  // 1. Initial validations (Check existence outside transaction to keep it short)
  const [checkUserByEmail, checkUserByPhone, settings, existStage, existRank] =
    await Promise.all([
      trimmedEmail
        ? db.findFirst({
            model: "user",
            where: { email: { equals: trimmedEmail, mode: "insensitive" } },
          })
        : Promise.resolve(null),
      trimmedPhone
        ? db.findFirst({
            model: "user",
            where: { phone: trimmedPhone },
          })
        : Promise.resolve(null),
      db.findFirst({ model: "settings" }),
      db.findFirst({ model: "stage", where: { id: stageId } }),
      db.findFirst({ model: "ranks", where: { id: rankId } }),
    ]);
  const image_path = req.file?.finalPath || req.file?.path;

  const userRole = await db.findFirst({
    model: "role",
    where: { name: "student" },
  });

  if (!existRank) {
    return errorResponse({ req, next, message: "RANK_NOT_FOUND", status: 404 });
  }

  if (!existStage) {
    return errorResponse({
      req,
      next,
      message: "STAGE_NOT_FOUND",
      status: 404,
    });
  }

  if (!userRole) {
    return errorResponse({ req, next, message: "ROLE_NOT_FOUND", status: 404 });
  }

  if (trimmedEmail && checkUserByEmail !== null) {
    return errorResponse({ req, next, message: "EMAIL_EXISTS", status: 400 });
  }
  if (trimmedPhone && checkUserByPhone !== null) {
    return errorResponse({ req, next, message: "PHONE_EXISTS", status: 400 });
  }
  if (existStage.rankId !== rankId) {
    return errorResponse({
      req,
      next,
      message: "STAGE_NOT_BELONG_TO_RANK",
      status: 404,
    });
  }

  if (plan_id) {
    const exitsPlan = await db.findFirst({
      model: "plan",
      where: { id: plan_id },
    });
    if (!exitsPlan) {
      return errorResponse({
        req,
        next,
        message: "PLAN_NOT_FOUND",
        status: 404,
      });
    }
  }
  const studentAge = resolveStudentAge({
    age: submittedAge,
    birthDate: birth_date,
  });

  // 2. Preparation (Password encryption)
  const hashedPassword = encryptText({ text: password });

  // OTP cycle commented out - account is confirmed upon admin approval from dashboard
  // const otp = generateOtp();
  // const hashedOtp = await hash({ password: otp });
  // await redis.set(`${phone}_otp_register`, hashedOtp);
  // await redis.expire(`${phone}_otp_register`, 60 * 10);
  // await redis.set(`${phone}_otp_attempts`, 0, { EX: 60 * 10 });

  // const smsResult = await sendSMS({
  //   phone,
  //   codeCountry,
  //   otp,
  // });

  // if (!smsResult.success) {
  //   const errorMsg =
  //     smsResult.code === "ETIMEDOUT"
  //       ? "SMS_SERVICE_TIMEOUT"
  //       : "SMS_SEND_FAILED";
  //   return errorResponse({ req, next, message: errorMsg, status: 500 });
  // }

  // 5. Transactional Database Operations
  await db.transaction(async (tx) => {
    // Create User record
    const prefix = settings?.userPrefix || "mr_mahmoud";
    const username = `${name.trim().replace(/\s+/g, "-")}${nanoid(5)}_${prefix}`;
    const effectiveCodeCountry = trimmedPhone
      ? trimmedCodeCountry || "20"
      : null;

    const user = await tx.create({
      model: "user",
      data: {
        name,
        email: trimmedEmail,
        age: studentAge,
        username,
        password: hashedPassword,
        phone: trimmedPhone,
        code_country: effectiveCodeCountry,
        role: { connect: { id: userRole.id } },
        timezone: req.timezone || DEFAULT_TIMEZONE,
        confirmAt: null,
        status: "pending",
      },
    });

    // Store Student metadata in Redis (keyed by phone if present, else email)
    const redisIdentifier = trimmedPhone || trimmedEmail;
    await redis.set(
      `${redisIdentifier}_Student_data`,
      JSON.stringify({
        name,
        email: trimmedEmail,
        password: hashedPassword,
        phone: trimmedPhone,
        code_country: effectiveCodeCountry,
        birth_date: birth_date || null,
        gender,
        age: studentAge,
        country,
        timezone: req.timezone || DEFAULT_TIMEZONE,
        user_id: user.id,
        stageId: existStage.id,
        rankId: existRank.id,
        parentNumber: parentNumber || null,
      }),
    );

    await redis.expire(`${redisIdentifier}_Student_data`, 60 * 60 * 24);

    // Create Subscription Request if a plan is selected
    await tx.create({
      model: "subscription_requests",
      data: {
        user_id: user.id,
        planId: plan_id || null,
        subscrption_img: image_path || null,
      },
    });

    // Notify Admins about new student subscription request
    notifyAdmins({
      type: "NEW_STUDENT_SUBSCRIPTION_REQUEST",
      title_ar: "طلب اشتراك طالب جديد",
      title_en: "New Student Subscription Request",
      message_ar: `قام الطالب "${name}" بتقديم طلب اشتراك جديد.`,
      message_en: `Student "${name}" submitted a new subscription request.`,
    }).catch((err) =>
      console.error("Failed to notify admins of subscription request:", err),
    );
  });

  return successResponse({
    res,
    req,
    status: 201,
    userRole,
    message: "USER_CREATED_SUCCESS",
  });
});

export const login = asyncHandler(async (req, res, next) => {
  const { username, password } = req.body;
 const identifier = username?.trim();
  if (!identifier || !password) {
    return errorResponse({
      req,
      next,
      message: "MISSING_CREDENTIALS",
      status: 400,
    });
  }

  const isEmail = identifier.includes("@");
  const user = await db.findFirst({
    model: "user",
    where: isEmail
      ? { email: { equals: identifier, mode: "insensitive" } }
      : { phone: identifier },
    include: {
      role: {
        include: {
          rolePermissions: {
            include: {
              permission: true,
            },
          },
        },
      },
      subscriptionRequests: true,
    },
  });

  const subscriptionRequest = user?.subscriptionRequests?.find(
    (request) => request.status === "pending",
  );
  if (subscriptionRequest) {
    return errorResponse({
      req,
      next,
      message: "USER_ALREADY_HAVE_PENDING_SUBSCRIPTION_REQUEST",
      status: 400,
    });
  }

  if (!user || !user.password) {
    return errorResponse({
      req,
      next,
      message: "USER_NOT_FOUND_OR_UNCONFIRMED",
      status: 404,
    });
  }
  const matchedPassword = await compare({ password, hash: user.password });
  if (!matchedPassword) {
    return errorResponse({
      req,
      next,
      message: "INVALID_CREDENTIALS",
      status: 401,
    });
  }
  if (!user.confirmAt) {
    return errorResponse({
      req,
      next,
      message: "USER_NOT_CONFIRMED",
      status: 401,
    });
  }
  if (user.status === "disabled" || user.status === "blocked") {
    return errorResponse({
      req,
      next,
      message: "USER_ACCOUNT_DISABLED",
      status: 403,
    });
  }

  const accessToken = generateToken({ user, tokenType: "access" });
  const refreshToken = generateToken({ user, tokenType: "refresh" });

  res.cookie("refreshToken", refreshToken, {
    httpOnly: true,
    secure: true,
    sameSite: "none",
    maxAge: 60 * 60 * 24 * 30 * 1000,
  });
  return successResponse({
    res,
    req,
    status: 200,
    message: "LOGIN_SUCCESS",
    data: {
      accessToken,
      role: user?.role?.name ? user.role.name : req.t("USER_NO_ROLE"),
      permissions: user?.role?.rolePermissions.map((rolePermission) => {
        return {
          name: rolePermission.permission.name,
          code: rolePermission.permission.code,
        };
      }),
      hasPendingSubscriptionRequest: !!subscriptionRequest,
    },
  });
});

/* -------------------------------------------------------------------------- */
/*                RESEND OTP         And VERIFY ACCOUNT                         */
/* -------------------------------------------------------------------------- */

// OTP cycle commented out - account is confirmed upon admin approval from dashboard
export const resendOtp = asyncHandler(async (req, res, next) => {
  return successResponse({
    res,
    req,
    status: 200,
    message: "OTP_SENT_SUCCESS",
  });
  /*
  const { phone, email, codeCountry } = req.body;
  const targetPhone = phone;

  if (!targetPhone) {
    return errorResponse({ req, next, message: "PHONE_REQUIRED", status: 400 });
  }

  const isConfirmed = await db.findFirst({
    model: "user",
    where: { phone: targetPhone, confirmAt: { not: null } },
  });
  if (isConfirmed) {
    return errorResponse({
      req,
      next,
      message: "USER_ALREADY_CONFIRMED",
      status: 400,
    });
  }

  const existingUser = await db.findFirst({
    model: "user",
    where: { phone: targetPhone },
  });
  if (!existingUser) {
    return errorResponse({
      req,
      next,
      message: "USER_NOT_FOUND",
      status: 404,
    });
  }

  const isHaveOtp = await redis.get(`${targetPhone}_otp_register`);
  if (isHaveOtp) {
    return errorResponse({
      req,
      next,
      message: "WAIT_BEFORE_NEW_OTP",
      status: 400,
    });
  }

  const otp = generateOtp();
  const hashedOtp = await hash({ password: otp });
  await redis.set(`${targetPhone}_otp_register`, hashedOtp);
  await redis.expire(`${targetPhone}_otp_register`, 60 * 10);
  await redis.set(`${targetPhone}_otp_attempts`, 0, { EX: 60 * 10 }); // Reset attempts

  const smsResult = await sendSMS({
    phone: targetPhone,
    codeCountry: existingUser.code_country || codeCountry || "20",
    otp,
  });

  if (!smsResult.success) {
    return errorResponse({
      req,
      next,
      message: "SMS_SEND_FAILED",
      status: 500,
    });
  }

  return successResponse({
    res,
    req,
    status: 200,
    message: "OTP_SENT_SUCCESS",
  });
  */
});

export const verifyAccount = asyncHandler(async (req, res, next) => {
  return successResponse({
    res,
    req,
    status: 200,
    message: "USER_VERIFIED_SUCCESS",
  });
  /*
  const { phone, otp } = req.body;
  const targetPhone = phone;

  if (!targetPhone) {
    return errorResponse({ req, next, message: "PHONE_REQUIRED", status: 400 });
  }

  const hashedOtp = await redis.get(`${targetPhone}_otp_register`);

  const attemptsKey = `${targetPhone}_otp_attempts`;
  const attempts = await redis.incr(attemptsKey);
  if (attempts > 5) {
    return errorResponse({
      req,
      next,
      message: "TOO_MANY_ATTEMPTS",
      status: 429,
    });
  }

  if (!hashedOtp) {
    return errorResponse({ req, next, message: "INVALID_OTP", status: 401 });
  }

  const comparedPassword = await compare({ password: otp, hash: hashedOtp });
  if (!comparedPassword) {
    return errorResponse({ req, next, message: "INVALID_OTP", status: 401 });
  }
  const matchedUser = await db.findFirst({
    model: "user",
    where: { phone: targetPhone },
  });
  if (!matchedUser) {
    return errorResponse({ req, next, message: "USER_NOT_FOUND", status: 404 });
  }
  await redis.del(`${targetPhone}_otp_register`);
  await redis.del(`${targetPhone}_otp_attempts`);

  const user = await db.updateOne({
    model: "user",
    where: { phone: targetPhone },
    data: { confirmAt: new Date().toISOString(), status: "active" },
  });

  if (!user) {
    return errorResponse({ req, next, message: "USER_NOT_FOUND", status: 404 });
  }
  return successResponse({
    res,
    req,
    status: 200,
    message: "USER_VERIFIED_SUCCESS",
  });
  */
});

export const forgetPassword = asyncHandler(async (req, res, next) => {
  const { phone, codeCountry } = req.body;
  if (!phone) {
    return errorResponse({ req, next, message: "PHONE_REQUIRED", status: 400 });
  }

  const checkuser = await db.findFirst({
    model: "user",
    where: { phone, confirmAt: { not: null } },
  });
  if (!checkuser) {
    return errorResponse({
      req,
      next,
      message: "USER_NOT_FOUND_OR_UNCONFIRMED",
      status: 404,
    });
  }
  const otp = generateOtp();
  const hashedOtp = await hash({ password: otp });
  await redis.set(`${phone}_otp_forget_password`, hashedOtp);
  await redis.expire(`${phone}_otp_forget_password`, 60 * 10);
  await redis.set(`${phone}_otp_forget_attempts`, 0, { EX: 60 * 10 });

  const smsResult = await sendSMS({
    phone,
    codeCountry: checkuser.code_country || codeCountry || "20",
    otp,
  });

  if (!smsResult.success) {
    return errorResponse({
      req,
      next,
      message: "SMS_SEND_FAILED",
      status: 500,
    });
  }

  return successResponse({
    res,
    req,
    status: 200,
    message: "OTP_SENT_SUCCESS",
  });
});

export const resetPassword = asyncHandler(async (req, res, next) => {
  const { phone, otp, password } = req.body;
  if (!phone) {
    return errorResponse({ req, next, message: "PHONE_REQUIRED", status: 400 });
  }

  const checkuser = await db.findFirst({ model: "user", where: { phone } });
  if (!checkuser) {
    return errorResponse({ req, next, message: "USER_NOT_FOUND", status: 404 });
  }
  const hashedOtp = await redis.get(`${phone}_otp_forget_password`);

  if (!hashedOtp) {
    return errorResponse({ req, next, message: "INVALID_OTP", status: 404 });
  }

  const attemptsKey = `${phone}_otp_forget_attempts`;
  const attempts = await redis.incr(attemptsKey);
  if (attempts > 5) {
    return errorResponse({
      req,
      next,
      message: "TOO_MANY_ATTEMPTS",
      status: 429,
    });
  }

  const comparedPassword = await compare({ password: otp, hash: hashedOtp });
  if (!comparedPassword) {
    return errorResponse({ req, next, message: "INVALID_OTP", status: 401 });
  }

  const hashedPassword = await hash({ password });
  await db.updateOne({
    model: "user",
    where: { phone },
    data: { password: hashedPassword },
  });
  await redis.del(`${phone}_otp_forget_password`);
  await redis.del(`${phone}_otp_forget_attempts`);

  return successResponse({
    res,
    req,
    status: 200,
    message: "PASSWORD_RESET_SUCCESS",
  });
});


export const refresh = asyncHandler(async (req, res, next) => {
  const { refreshToken } = req.cookies;

  if (!refreshToken) {
    return errorResponse({
      req,
      next,
      message: "NO_REFRESH_TOKEN",
      status: 401,
    });
  }
  const verify = verifyToken({ token: refreshToken, tokenType: "refresh" });

  const user = await db.findFirst({
    model: "user",
    where: { id: verify.id, confirmAt: { not: null } },
  });
  if (!user) {
    return errorResponse({
      req,
      next,
      message: "INVALID_REFRESH_TOKEN",
      status: 401,
    });
  }
  const accessToken = generateToken({ user, tokenType: "access" });
  const newRefreshToken = generateToken({ user, tokenType: "refresh" });

  const cookie = res.cookie("refreshToken", newRefreshToken, {
    httpOnly: true,
    secure: true,
    sameSite: "strict",
    maxAge: 60 * 60 * 1000,
  });

  return successResponse({
    res,
    req,
    status: 200,
    message: "TOKEN_REFRESH_SUCCESS",
    data: { accessToken },
  });
});

// export const googleSignUp = asyncHandler(async (req, res, next) => {
//   const { idToken } = req.body;
//   const verify = await googleVerify(idToken);
//   if (!verify) {
//     return errorResponse({ req, next, message: "INVALID_TOKEN", status: 401 });
//   }

//   if (!verify.email_verified) {
//     return errorResponse({
//       req,
//       next,
//       message: "EMAIL_NOT_VERIFIED",
//       status: 401,
//     });
//   }

//   let user = await db.findFirst({
//     model: "user",
//     where: { email: verify.email },
//   });

//   if (!user) {
//     const settings = await db.findFirst({ model: "settings" });
//     const prefix = settings?.userPrefix || "mr_mahmoud";
//     const fullName = `${verify.given_name} ${verify.family_name}`;
//     const username = `${fullName.trim().replace(/\s+/g, "-")}${nanoid(5)}_${prefix}`;
//     console.log(username);

//     await db.transaction(async (tx) => {
//       user = await tx.create({
//         model: "user",
//         data: {
//           name: fullName,
//           email: verify.email,
//           username,
//           provider: "google",
//           googleId: verify.sub,
//           confirmAt: new Date().toISOString(),
//           status: "pending",
//           ...(studentRole && { roleId: studentRole.id }),
//         },
//       });

//       await tx.create({
//         model: "subscription_requests",
//         data: {
//           user_id: user.id,
//           planId: null,
//         },
//       });
//     });
//   }

//   return successResponse({
//     res,
//     req,
//     status: 201,
//     message: "USER_CREATED_SUCCESS",
//     data: {},
//   });
// });
// export const googlelogin = asyncHandler(async (req, res, next) => {
//   const { idToken, provider } = req.body;
//   if (provider !== "google") {
//     return errorResponse({
//       req,
//       next,
//       message: "INVALID_PROVIDER",
//       status: 401,
//     });
//   }
//   const verify = await googleVerify(idToken);
//   if (!verify) {
//     return errorResponse({ req, next, message: "INVALID_TOKEN", status: 401 });
//   }
//   if (!verify.email_verified) {
//     return errorResponse({
//       req,
//       next,
//       message: "EMAIL_NOT_VERIFIED",
//       status: 401,
//     });
//   }

//   const user = await db.findFirst({
//     model: "user",
//     where: { googleId: verify.sub, provider: "google", email: verify.email },
//   });
//   if (!user) {
//     return errorResponse({ req, next, message: "USER_NOT_FOUND", status: 404 });
//   }
//   if (user.password) {
//     return errorResponse({
//       req,
//       next,
//       message: "INVALID_CREDENTIALS",
//       status: 401,
//     });
//   }

//   if (user.phone) {
//     user.phone = await decryptText({ text: user.phone });
//   }

//   const accessToken = generateToken({ user, tokenType: "access" });
//   const refreshToken = generateToken({ user, tokenType: "refresh" });

//   res.cookie("refreshToken", refreshToken, {
//     httpOnly: true,
//     secure: true,
//     sameSite: "strict",
//     maxAge: 60 * 60 * 1000,
//   });

//   return successResponse({
//     res,
//     req,
//     status: 200,
//     message: "LOGIN_SUCCESS",
//     data: { accessToken },
//   });
// });
