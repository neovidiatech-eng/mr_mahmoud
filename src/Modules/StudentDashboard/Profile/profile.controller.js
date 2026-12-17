import {
  asyncHandler,
  errorResponse,
  successResponse,
} from "../../../Utils/Response.js";
import { hash } from "../../../Utils/Security/index.js";
import * as db from "../../../database/dbService.js";
import {
  createError,
  resolveStudentAge,
} from "../../../Utils/Helpers.js";
import { studentTypes } from "../../../Utils/Enums/index.js";

export const getProfile = asyncHandler(async (req, res, next) => {
  const user = await db.findOne({
    model: "student",
    where: {
      user_id: req.user.id,
    },

    include: {
      user: {
        select: {
          id: true,
          email: true,
          username: true,
          name: true,
          phone: true,
          provider: true,
          googleId: true,
          createdAt: true,
          code_country: true,
          status: true,
          gender: true,
          age: true,
          timezone: true,
        },
      },
      schedules: {
        include: {
          teacher: {
            select: {
              user: {
                select: {
                  id: true,
                  name: true,
                  email: true,
                  phone: true,
                  image: true,
                },
              },
            },
          },
          course: {
            select: {
              id: true,
              title_ar: true,
              title_en: true,
            },
          },
        },
      },

      plan: {
        select: {
          id: true,
          name: true,
          description: true,
          price: true,
          duration: true,
          features: true,
          sessionsCount: true,
          rescheduleCount: true,
          currency: {
            select: {
              id: true,
              name_en: true,
              symbol: true,
            },
          },
        },
      },
      rank: true,
    },
  });
  if (!user) {
    const error = createError({
      message: "STUDENT_NOT_FOUND",
      status: 404,
      next,
    });
    throw error;
  }
  return successResponse({
    res,
    req,
    data: user,
    status: 200,
    message: "FETCH_SUCCESS",
  });
});

export const getProfileQr = asyncHandler(async (req, res, next) => {
  const { token } = req.params;

  if (!token) {
    const error = createError({
      message: "INVALID_TOKEN",
      status: 400,
      next,
    });
    throw error;
  }

  console.log({
    hasToken: Boolean(token),
    tokenLength: token?.length,
  });

  const student = await db.findFirst({
    model: "student",
    where: {
      qrToken: token,
      qrActive: true,
      type: studentTypes.ONSITE,
    },
    include: {
      user: {
        select: {
          id: true,
          email: true,
          username: true,
          name: true,
          phone: true,
          provider: true,
          googleId: true,
          createdAt: true,
          code_country: true,
          status: true,
          gender: true,
          age: true,
          timezone: true,
        },
      },
      exams: true,
      homeworks: true,
      attendances: true,
    },
  });

  if (!student) {
    const error = createError({
      message: "STUDENT_NOT_FOUND",
      status: 404,
      next,
    });
    throw error;
  }

  return successResponse({
    res,
    req,
    data: student,
    status: 200,
    message: "FETCH_SUCCESS",
  });
});

export const updateProfile = asyncHandler(async (req, res, next) => {
  const user = req.user;
  const {
    name,
    username,
    password,
    phone,
    phone_code,
    age,
    birth_date,
    gender,
    country,
    timezone,
  } = req.body;
  const student = await db.findFirst({
    model: "student",
    where: {
      user_id: user.id,
    },
    include: { user: true },
  });

  if (!student) {
    const error = createError({
      message: "STUDENT_NOT_FOUND",
      status: 404,
      next,
    });
    throw error;
  }

  // Check if username already exists
  if (username && username !== student.user.username) {
    const existingUsername = await db.findOne({
      model: "user",
      where: { username },
    });
    if (existingUsername)
      return errorResponse({
        req,
        message: "USERNAME_EXISTS",
        next,
        status: 400,
      });
  }

  const hasPhoneUpdate = phone !== undefined;
  const trimmedPhone = hasPhoneUpdate ? phone?.trim() || null : undefined;
  const hasPhoneCodeUpdate = phone_code !== undefined;
  const trimmedPhoneCode = hasPhoneCodeUpdate
    ? phone_code?.trim() || null
    : undefined;

  if (hasPhoneUpdate && trimmedPhone === null && !student.user.email) {
    return errorResponse({
      req,
      message: "EMAIL_OR_PHONE_REQUIRED",
      next,
      status: 400,
    });
  }

  if (trimmedPhone && trimmedPhone !== student.user.phone) {
    const existingPhone = await db.findOne({
      model: "user",
      where: { phone: trimmedPhone },
    });
    if (existingPhone)
      return errorResponse({
        req,
        message: "PHONE_EXISTS",
        next,
        status: 400,
      });
  }

  const hashedPassword = password ? await hash({ password }) : undefined;
  const shouldCalculateAge = age !== undefined || birth_date;
  const studentAge = shouldCalculateAge
    ? resolveStudentAge({ age, birthDate: birth_date })
    : null;

  let user_updated = student.user;
  if (
    name ||
    username ||
    password ||
    hasPhoneUpdate ||
    hasPhoneCodeUpdate ||
    age ||
    birth_date ||
    gender ||
    timezone
  ) {
    user_updated = await db.updateOne({
      model: "user",
      where: {
        id: user.id,
      },
      data: {
        ...(name && { name }),
        ...(username && { username }),
        ...(hashedPassword && { password: hashedPassword }),
        ...(hasPhoneUpdate && { phone: trimmedPhone }),
        ...(hasPhoneCodeUpdate && { code_country: trimmedPhoneCode }),
        ...(studentAge !== null ? { age: studentAge } : {}),
        ...(gender && { gender }),
        ...(timezone && { timezone }),
      },
    });
  }

  if (country || birth_date) {
    await db.updateOne({
      model: "student",
      where: { id: student.id },
      data: {
        ...(country && { country }),
        ...(birth_date && { birth_date: new Date(birth_date) }),
      },
    });
  }

  if (!user_updated) {
    const error = createError({
      message: "UPDATE_FAILED",
      status: 500,
      next,
    });
    throw error;
  }

  delete user_updated.password;

  return successResponse({
    res,
    req,
    data: user_updated,
    status: 200,
    message: "UPDATE_SUCCESS",
  });
});
