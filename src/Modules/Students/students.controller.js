import {
  asyncHandler,
  successResponse,
  errorResponse,
} from "../../Utils/Response.js";
import * as db from "../../database/dbService.js";
import { ensureExists } from "../../database/genericService.js";
import { decryptText, hash, encryptText } from "../../Utils/Security/index.js";
import { DEFAULT_TIMEZONE } from "../../Utils/Date/time.js";
import { resolveStudentAge } from "../../Utils/Helpers.js";
import { nanoid } from "nanoid";
import crypto from "crypto";
import { studentTypes } from "../../Utils/Enums/studentTypes.js";
import { userStatus } from "../../Utils/Enums/status.js";
import { title } from "process";

const getStartingPointLectureIds = async ({
  rankId,
  startingCourseId,
  startingLectureId,
}) => {
  if (!startingCourseId && !startingLectureId) return [];

  const courses = await db.findMany({
    model: "courses",
    where: { rankId },
    orderBy: { createdAt: "asc" },
    include: {
      lectures: {
        orderBy: { order: "asc" },
      },
    },
  });

  const selectedCourseIndex = courses.findIndex(
    (course) => course.id === startingCourseId,
  );

  if (selectedCourseIndex === -1) {
    const error = new Error("COURSE_NOT_FOUND");
    error.cause = 404;
    error.isMessageKey = true;
    throw error;
  }

  const selectedCourse = courses[selectedCourseIndex];
  const selectedLecture = selectedCourse.lectures.find(
    (lecture) => lecture.id === startingLectureId,
  );

  if (!selectedLecture) {
    const error = new Error("LECTURE_NOT_FOUND");
    error.cause = 404;
    error.isMessageKey = true;
    throw error;
  }

  return [
    ...courses
      .slice(0, selectedCourseIndex)
      .flatMap((course) => course.lectures.map((lecture) => lecture.id)),
    ...selectedCourse.lectures
      .filter((lecture) => lecture.order < selectedLecture.order)
      .map((lecture) => lecture.id),
  ];
};

export const getAllStudents = asyncHandler(async (req, res, next) => {
  const { search, country, plans, page = 1, limit = 10, status } = req.query;

  const hasPlan = { planId: { not: null } };
  const hasCourse = {coursePurchases:{some:{}}};

  const plansFilter = plans ==="plan" ? hasPlan :plans === "course" ? hasCourse : {OR:[hasPlan,hasCourse]};


  const where = {...plansFilter};
  if (search || status) {
    where.user = {
      ...(search && {
        OR: [
          { name: { contains: search, mode: "insensitive" } },
          { email: { contains: search, mode: "insensitive" } },
          { phone: { contains: search, mode: "insensitive" } },
        ],
      }),
      ...(status && { status }),
    };
  }
  if (country) {
    where.country = country;
  }
  const activeStudents = await db.count({
    model: "student",
    where: { ...plansFilter,user: { status: userStatus.active } },
  });
  const inactiveStudents = await db.count({
    model: "student",
    where: { ...plansFilter,user: { status: { not: userStatus.active } } },
  });
  const totalStudents = await db.count({ model: "student",where: plansFilter });

  const { items: students, pagination } =
    await db.findManyWithPaginationAndCount({
      model: "student",
      where,
      page,
      limit,
      include: {
        user: {
          include: {
            role: {
              select: {
                name: true,
              },
            },
          },
        },
        plan: true,
        coursePurchases:{
          orderBy:{purchasedAt:"desc"},
          include:{
            course:{
              select:{
                id:true,
                title_ar:true,
                title_en:true,
                price:true,
                image:true,
                rankId:true,
                stageId:true,
              }
            }
          }
          },

          
        },
        stage: {
          select: {
            id: true,
            name_ar: true,
            name_en: true,
            slug: true,
            rank: {
              select: {
                id: true,
                name_ar: true,
                name_en: true,
              },
            },
          },
        },
        studentQuizzes: {
          orderBy: {
            createdAt: "desc",
          },
          include: {
            quiz: {
              select: {
                id: true,
                title_ar: true,
                title_en: true,
                slug: true,
                total_points: true,
                pass_points: true,
                duration_min: true,
                course: {
                  select: {
                    title_ar: true,
                    title_en: true,
                    createdAt: true,
                    description_ar: true,
                    description_en: true,
                    keywords: true,
                    rankId: true,
                    stageId: true,
                  },
                },
              },
            },
          },
        },
      },
    );
  const studentsData = await Promise.all(
    students.map(async (student) => {
      const decryptedPassword = student.user.password
        ? await decryptText({ text: student.user.password })
        : undefined;
      return {
        ...student,
        user: {
          ...student.user,
          ...(decryptedPassword && { password: decryptedPassword }),
        },
      };
    }),
  );

  return successResponse({
    res,
    req,
    message: "FETCH_SUCCESS",
    data: {
      studentsData,
      pagination,
      status: { activeStudents, inactiveStudents, totalStudents },
    },
    status: 200,
  });
});
const parseBoolean = (value) => {
  if (typeof value === "boolean") return value;

  if (value === "true") return true;
  if (value === "false") return false;

  return undefined;
};
export const createStudent = asyncHandler(async (req, res, next) => {
  const {
    name,
    email,
    password,
    phone,
    parentNumber,
    phone_code,
    country,
    planId,
    age,
    birth_date,
    gender,
    rankId,
    stageId,
    startingCourseId,
    startingLectureId,
    type,
    status
  } = req.body;

  const trimmedEmail = email?.trim() || null;
  const trimmedPhone = phone?.trim() || null;
  const trimmedPhoneCode = phone_code?.trim() || null;

  if (!trimmedEmail && !trimmedPhone) {
    return errorResponse({
      req,
      next,
      message: "EMAIL_OR_PHONE_REQUIRED",
      status: 400,
    });
  }

  const studentAge = resolveStudentAge({ age, birthDate: birth_date });

  const [checkUserByEmail, checkUserByPhone, checkPlan, studentRole, settings] =
    await Promise.all([
      trimmedEmail
        ? db.findFirst({
            model: "user",
            where: { email: { equals: trimmedEmail, mode: "insensitive" } },
          })
        : Promise.resolve(null),
      trimmedPhone
        ? db.findOne({ model: "user", where: { phone: trimmedPhone } })
        : Promise.resolve(null),
      db.findOne({ model: "plan", where: { id: planId } }),
      db.findFirst({
        model: "role",
        where: { name: { equals: "student", mode: "insensitive" } },
      }),
      db.findFirst({ model: "settings" }),
    ]);

  if (checkUserByPhone)
    return errorResponse({
      req,
      next,
      message: "PHONE_EXISTS",
      status: 400,
    });

  if (checkUserByEmail)
    return errorResponse({
      req,
      next,
      message: "EMAIL_EXISTS",
      status: 400,
    });

  if (!checkPlan)
    return errorResponse({ req, next, message: "PLAN_NOT_FOUND", status: 404 });

  let targetRankId = rankId;
  if (!targetRankId && stageId) {
    const stage = await db.findOne({ model: "stage", where: { id: stageId } });
    if (stage) targetRankId = stage.rankId;
  }

  const rank = targetRankId
    ? await db.findOne({ model: "ranks", where: { id: targetRankId } })
    : null;

  if (!rank)
    return errorResponse({
      req,
      next,
      message: "RANK_NOT_FOUND",
      status: 404,
    });

  const effectiveRankId = rank.id;
  let stage = null;

  if (stageId) {
    stage = await db.findOne({
      model: "stage",
      where: { id: stageId },
    });

    if (!stage) {
      return errorResponse({
        req,
        next,
        message: "STAGE_NOT_FOUND",
        status: 404,
      });
    }

    if (stage.rankId !== effectiveRankId) {
      return errorResponse({
        req,
        next,
        message: "STAGE_DOES_NOT_BELONG_TO_RANK",
        status: 400,
      });
    }
  }
  const completedLectureIds = await getStartingPointLectureIds({
    rankId: effectiveRankId,
    startingCourseId,
    startingLectureId,
  });

  const hashedPassword = encryptText({ text: password });

  // Fetch system wallet before the transaction so we can reference its id inside
  const systemWallet = await db.findFirst({
    model: "wallet",
    where: { type: "system" },
  });

  if (!systemWallet) {
    return errorResponse({
      req,
      next,
      message: "SYSTEM_WALLET_NOT_FOUND",
      status: 500,
    });
  }

  // Resolve timezone — use provided, or request-detected/default timezone
  const userTimezone = req.timezone || DEFAULT_TIMEZONE;

  let createdStudent;

  await db.transaction(async (tx) => {
    // 1. Create user
    const prefix = settings?.userPrefix || "mr_mahmoud";
    const username = `${name.trim().replace(/\s+/g, "-")}_${nanoid(3)}_${prefix}`;

    const image_path = req.file?.finalPath || req.file?.path || req.body.image;

    const user = await tx.create({
      model: "user",
      data: {
        name,
        email: trimmedEmail,
        username,
        phone: trimmedPhone,
        password: hashedPassword,
        code_country: trimmedPhone ? trimmedPhoneCode : null,
        status: status || userStatus.active,
        confirmAt: new Date(),
        gender,
        age: studentAge,
        timezone: userTimezone,
        ...(image_path && { image: image_path }),
        ...(studentRole && { roleId: studentRole.id }),
      },
    });
    let qrToken;
    if (type === studentTypes.ONSITE || type === "onsite") {
      qrToken = crypto.randomBytes(32).toString("hex");
    }

    // 2. Create student profile
    createdStudent = await tx.create({
      model: "student",
      data: {
        user: { connect: { id: user.id } },
        parentNumber: parentNumber || undefined,
        country,
        plan: { connect: { id: planId } },
        ...(birth_date && { birth_date: new Date(birth_date) }),
        sessions: checkPlan.sessionsCount,
        sessions_attended: 0,
        liveSessionsCount: checkPlan.liveSessionsCount,
        attendedLiveSessions: 0,
        liveSessionsRemaining: checkPlan.liveSessionsCount,
        sessions_remaining: checkPlan.sessionsCount,
        rank: { connect: { id: effectiveRankId } },
        stage: { connect: { id: stageId } },
        ...(qrToken && { qrToken, qrActive: true }),
        type,
      },
      include: {
        user: true,
        plan: true,
        rank: true,
      },
    });

    if (completedLectureIds.length) {
      await tx.createMany({
        model: "user_lectures",
        data: completedLectureIds.map((lectureId) => ({
          userId: user.id,
          lectureId,
          status: "completed",
          progress: 100,
          completedAt: new Date(),
        })),
      });
    }

    // 3. Create subscription record
    const subscription = await tx.create({
      model: "Subscription",
      data: {
        userId: user.id,
        planId,
        status: "active",
        amount: parseFloat(checkPlan.price) || 0,
        currencyId: checkPlan.currencyId,
        startDate: new Date(),
        paidAt: new Date(),
      },
    });

    const amount = parseFloat(checkPlan.price) || 0;

    // 4. Create ledger transaction record
    await tx.create({
      model: "Transaction",
      data: {
        walletId: systemWallet.id,
        type: "subscription",
        amount,
        status: "completed",
        reason: "subscription",
        subscriptionId: subscription.id,
      },
    });

    // 5. Increment system wallet balance
    await tx.updateOne({
      model: "Wallet",
      where: { id: systemWallet.id },
      data: { balance: { increment: amount } },
    });
  });

  if (createdStudent && createdStudent.user) {
    if (createdStudent.user.password) {
      createdStudent.user.password = await decryptText({
        text: createdStudent.user.password,
      });
    }
  }

  return successResponse({
    res,
    req,
    message: "CREATE_SUCCESS",
    data: createdStudent,
    status: 201,
  });
});

export const getStudentById = asyncHandler(async (req, res, next) => {
  const { id } = req.params;

  const student = await ensureExists({
    model: "student",
    where: { id },
    include: {
      user: {
        include: {
          reviewsReceived: true,
        },
      },
      plan: true,
    },
    message: "STUDENT_NOT_FOUND",
  });

  if (student.user.password) {
    student.user.password = await decryptText({ text: student.user.password });
  }

  return successResponse({
    res,
    req,
    message: "FETCH_SUCCESS",
    data: student,
    status: 200,
  });
});

export const updateStudent = asyncHandler(async (req, res, next) => {
  const { id } = req.params;
  const {
    name,
    username,
    password,
    phone,
    phone_code,
    parentNumber,
    country,
    planId,
    birth_date,
    age,
    gender,
    rankId,
    stageId,
    timezone,
    type,
    regenerateQr,
    qrActive,
    status
  } = req.body;

  const student = await ensureExists({
    model: "student",
    where: { id },
    include: { user: true },
  });

  if (username && username !== student.user.username) {
    const existing = await db.findOne({ model: "user", where: { username } });
    if (existing)
      return errorResponse({
        req,
        next,
        message: "USERNAME_EXISTS",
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
      next,
      message: "EMAIL_OR_PHONE_REQUIRED",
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
        next,
        message: "PHONE_EXISTS",
        status: 400,
      });
  }

  if (planId && planId !== student.planId) {
    const plan = await db.findOne({ model: "plan", where: { id: planId } });
    if (!plan)
      return errorResponse({
        req,
        next,
        message: "PLAN_NOT_FOUND",
        status: 404,
      });
  }

  const shouldCalculateAge = age !== undefined || birth_date;
  const studentAge = shouldCalculateAge
    ? resolveStudentAge({ age, birthDate: birth_date })
    : null;

  if (rankId && rankId !== student.rankId) {
    const rank = await db.findOne({ model: "ranks", where: { id: rankId } });
    if (!rank)
      return errorResponse({
        req,
        next,
        message: "RANK_NOT_FOUND",
        status: 404,
      });
  }
  if (stageId && stageId !== student.stageId) {
    const stage = await db.findOne({
      model: "stage",
      where: { id: stageId },
    });

    if (!stage) {
      return errorResponse({
        req,
        next,
        message: "STAGE_NOT_FOUND",
        status: 404,
      });
    }

    if (stage.rankId !== (rankId || student.rankId)) {
      return errorResponse({
        req,
        next,
        message: "STAGE_DOES_NOT_BELONG_TO_RANK",
        status: 400,
      });
    }
  }

  if (
    password &&
    req.user.role.name !== "admin" &&
    req.user.role.name !== "super_admin"
  ) {
    return errorResponse({
      req,
      next,
      message: "ONLY_ADMIN_OR_SUPER_ADMIN_CAN_CHANGE_PASSWORDS",
      status: 403,
    });
  }

  const hashedPassword = password ? encryptText({ text: password }) : undefined;

  const image_path = req.file?.finalPath || req.file?.path || req.body.image;

  // Update user record if needed
  if (
    name ||
    username ||
    password ||
    hasPhoneUpdate ||
    hasPhoneCodeUpdate ||
    parentNumber ||
    birth_date ||
    age ||
    gender ||
    status ||
    timezone ||
    image_path
  ) {
    await db.updateOne({
      model: "user",
      where: { id: student.user_id },
      data: {
        ...(name && { name }),
        ...(username && { username }),
        ...(hashedPassword && { password: hashedPassword }),
        ...(gender && { gender }),
        ...(status && { status }),
        ...(studentAge !== null ? { age: studentAge } : {}),
        ...(hasPhoneUpdate && { phone: trimmedPhone }),
        ...(hasPhoneCodeUpdate && { code_country: trimmedPhoneCode }),
        ...(image_path && { image: image_path }),
        ...(timezone && { timezone }),
      },
    });
  }

  let newQrToken;
  if (regenerateQr || (type === "onsite" && !student.qrToken)) {
    newQrToken = crypto.randomBytes(32).toString("hex");
  }

  const updatedStudent = await db.updateOne({
    model: "student",
    where: { id },
    data: {
      ...(country && { country }),
      ...(planId && { plan: { connect: { id: planId } } }),
      ...(birth_date && { birth_date: new Date(birth_date) }),
      ...(type && { type }),
      ...(qrActive !== undefined && { qrActive }),
      ...(parentNumber && { parentNumber }),
      ...(newQrToken && { qrToken: newQrToken, qrActive: true }),
      ...(rankId && { rank: { connect: { id: rankId } } }),
      ...(stageId && { stage: { connect: { id: stageId } } }),
    },
    include: { user: true, plan: true },
  });

  if (updatedStudent.user.password) {
    updatedStudent.user.password = await decryptText({
      text: updatedStudent.user.password,
    });
  }

  return successResponse({
    res,
    req,
    message: "UPDATE_SUCCESS",
    data: updatedStudent,
    status: 200,
  });
});

export const deleteStudent = asyncHandler(async (req, res, next) => {
  const { id } = req.params;
  const student = await ensureExists({ model: "student", where: { id } });

  // Delete user (cascades to student)
  await db.deleteOne({ model: "user", where: { id: student.user_id } });

  return successResponse({
    res,
    req,
    message: "DELETE_SUCCESS",
    status: 200,
  });
});
