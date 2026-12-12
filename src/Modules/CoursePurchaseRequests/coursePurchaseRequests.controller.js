import fs from "node:fs";
import path from "node:path";
import * as db from "../../database/dbService.js";
import { isAdmin } from "../../Utils/Permissions/permissions.js";
import {
  asyncHandler,
  errorResponse,
  successResponse,
} from "../../Utils/Response.js";
import { decryptText, hash } from "../../Utils/Security/index.js";
import { notifyAdmins } from "../Notifications/notifications.service.js";
import { userStatus } from "../../Utils/Enums/status.js";

const requestInclude = {
  student: {
    include: {
      user: { select: { id: true, name: true, email: true, phone: true, status: true } },
    },
  },
  course: true,
};

const cleanUpUploadedFile = (file) => {
  if (!file) return;
  try {
    const filePath = file.path || file.finalPath;
    if (filePath && fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch (err) {
    console.error("[Clean Up Uploaded Receipt Image Error]:", err);
  }
};

export const createRequest = asyncHandler(async (req, res, next) => {
  const {
    name,
    email,
    phone,
    rankId,
    courseId,
    courseIds,
    parentPhone,
    notes,
    password,
  } = req.body;
  const receipt_img = req.file?.finalPath || req.file?.path || null;

  const trimmedName = name?.trim() || undefined;
  const trimmedEmail = email?.trim() || undefined;
  const trimmedPhone = phone?.trim() || undefined;
  const trimmedParentPhone = parentPhone?.trim() || undefined;
  const trimmedRankId = rankId?.trim() || undefined;
  const trimmedPassword = password?.trim() || undefined;

  // If client explicitly sent an expired/invalid Bearer token, prompt re-auth
  if (req.authTokenInvalid && !req.user) {
    cleanUpUploadedFile(req.file);
    return errorResponse({
      req,
      next,
      message: "UNAUTHORIZED_INVALID_TOKEN",
      status: 401,
      details: { code: "UNAUTHORIZED_INVALID_TOKEN", requiresLogin: true },
    });
  }

  // Logged-in non-student accounts (e.g., admin/teacher) cannot submit student purchases
  if (req.user && !req.user.student) {
    cleanUpUploadedFile(req.file);
    return errorResponse({
      req,
      next,
      message: "STUDENT_NOT_FOUND",
      status: 403,
    });
  }

  const targetCourseIds =
    Array.isArray(courseIds) && courseIds.length > 0
      ? courseIds
      : courseId
        ? [courseId]
        : [];

  if (targetCourseIds.length === 0) {
    cleanUpUploadedFile(req.file);
    return errorResponse({
      req,
      next,
      message: "COURSE_ID_REQUIRED",
      status: 400,
    });
  }

  // Verify at least one target course exists before creating a guest account
  const courses = await db.findMany({
    model: "courses",
    where: { id: { in: targetCourseIds } },
  });

  if (courses.length === 0) {
    cleanUpUploadedFile(req.file);
    return errorResponse({
      req,
      next,
      message: "COURSE_NOT_FOUND",
      status: 404,
    });
  }

  // 1. Resolve or Create Student
  let student = req.user?.student;

  if (!student) {
    if (!trimmedName) {
      cleanUpUploadedFile(req.file);
      return errorResponse({
        req,
        next,
        message: "MISSING_NAME",
        status: 400,
      });
    }

    if (!trimmedPhone) {
      cleanUpUploadedFile(req.file);
      return errorResponse({
        req,
        next,
        message: "PHONE_REQUIRED",
        status: 400,
      });
    }

    // Search existing user by phone or email
    const orConditions = [{ phone: trimmedPhone }];
    if (trimmedEmail) {
      orConditions.push({
        email: { equals: trimmedEmail, mode: "insensitive" },
      });
    }

    const existingUser = await db.findFirst({
      model: "user",
      where: { OR: orConditions },
      include: { student: true },
    });

    if (existingUser) {
      cleanUpUploadedFile(req.file);
      return errorResponse({
        req,
        next,
        message: "EMAIL_OR_PHONE_ALREADY_REGISTERED_PLEASE_LOGIN",
        status: 400,
        details: {
          code: "EMAIL_OR_PHONE_ALREADY_REGISTERED_PLEASE_LOGIN",
          requiresLogin: true,
          isPendingApproval: !existingUser.confirmAt,
        },
      });
    }

    if (!trimmedPassword) {
      cleanUpUploadedFile(req.file);
      return errorResponse({
        req,
        next,
        message: "PASSWORD_REQUIRED",
        status: 400,
      });
    }

    const studentRole = await db.findFirst({
      model: "role",
      where: { name: { equals: "student", mode: "insensitive" } },
    });

    const username = `${trimmedName.replace(/\s+/g, "_").toLowerCase()}_${Date.now().toString().slice(-6)}`;
    const hashedPassword = await hash({ password: trimmedPassword });

    await db.transaction(async (tx) => {
      const newUser = await tx.create({
        model: "user",
        data: {
          name: trimmedName,
          ...(trimmedEmail && { email: trimmedEmail }),
          phone: trimmedPhone,
          username,
          password: hashedPassword,
          status: "pending",
          ...(studentRole && { roleId: studentRole.id }),
        },
      });

      student = await tx.create({
        model: "student",
        data: {
          user_id: newUser.id,
          country: "Egypt",
          ...(trimmedParentPhone && { parentNumber: trimmedParentPhone }),
          ...(trimmedRankId && { rankId: trimmedRankId }),
        },
      });
    });
  }

  // Update parentNumber / rankId on student if missing
  if (student && (trimmedParentPhone || trimmedRankId)) {
    const updateData = {};
    if (trimmedParentPhone && !student.parentNumber)
      updateData.parentNumber = trimmedParentPhone;
    if (trimmedRankId && !student.rankId) updateData.rankId = trimmedRankId;
    if (Object.keys(updateData).length > 0) {
      await db.updateOne({
        model: "student",
        where: { id: student.id },
        data: updateData,
      });
    }
  }

  // 2. Create purchase requests for fetched courses
  const createdRequests = [];
  const errors = [];

  for (const cId of targetCourseIds) {
    const course = courses.find((el) => el.id === cId);

    if (!course) {
      errors.push({ courseId: cId, error: "COURSE_NOT_FOUND" });
      continue;
    }

    const alreadyPurchased = await db.findFirst({
      model: "CoursePurchase",
      where: { studentId: student.id, courseId: cId },
    });
    if (alreadyPurchased) {
      errors.push({ courseId: cId, error: "COURSE_ALREADY_PURCHASED" });
      continue;
    }

    const existingPending = await db.findFirst({
      model: "course_purchase_request",
      where: { studentId: student.id, courseId: cId, status: "pending" },
    });
    if (existingPending) {
      errors.push({ courseId: cId, error: "COURSE_PURCHASE_REQUEST_EXISTS" });
      continue;
    }

    const request = await db.create({
      model: "course_purchase_request",
      data: {
        studentId: student.id,
        courseId: cId,
        receipt_img,
        ...(trimmedParentPhone && { parentPhone: trimmedParentPhone }),
        ...(notes && { notes }),
      },
      include: requestInclude,
    });
    createdRequests.push(request);
  }

  if (createdRequests.length === 0 && errors.length > 0) {
    cleanUpUploadedFile(req.file);
    return errorResponse({
      req,
      next,
      message: errors[0].error,
      status: 400,
    });
  }

  // Notify Admins about new course purchase requests
  if (createdRequests.length > 0) {
    const studentName =
      req.user?.name || student?.user?.name || trimmedName || "طالب";
    for (const reqItem of createdRequests) {
      const courseTitle =
        reqItem.course?.title_ar || reqItem.course?.title_en || "كورس";
      notifyAdmins({
        type: "NEW_COURSE_PURCHASE_REQUEST",
        title_ar: "طلب شراء كورس جديد",
        title_en: "New Course Purchase Request",
        message_ar: `قام الطالب "${studentName}" بتقديم طلب شراء للكورس "${courseTitle}".`,
        message_en: `Student "${studentName}" submitted a purchase request for course "${courseTitle}".`,
      }).catch((err) =>
        console.error(
          "Failed to notify admins of course purchase request:",
          err,
        ),
      );
    }
  }
  return successResponse({
    res,
    req,
    message: "CREATE_SUCCESS",
    data: { requests: createdRequests, errors },
    status: 201,
  });
});

export const getRequests = asyncHandler(async (req, res, next) => {
  const { status, page, limit } = req.query;

  const condition = {};
  if (status) condition.status = status;

  if (!isAdmin(req.user)) {
    if (!req.user.student) {
      return errorResponse({
        req,
        next,
        message: "STUDENT_NOT_FOUND",
        status: 404,
      });
    }
    condition.studentId = req.user.student.id;
  }

  const { items, pagination } = await db.findManyWithPaginationAndCount({
    model: "course_purchase_request",
    where: condition,
    page: parseInt(page) || 1,
    limit: parseInt(limit) || 10,
    include: requestInclude,
    orderBy: { createdAt: "desc" },
  });
  const decryptedItems = await Promise.all(
    items.map(async (item) => {
      if (item.student?.user?.phone) {
        item.student.user.phone = await decryptText({
          text: item.student.user.phone,
        });
      }
      if (item.student?.parentNumber) {
        item.student.parentNumber = await decryptText({
          text: item.student.parentNumber,
        });
      }
      return item;
    }),
  );

  return successResponse({
    res,
    req,
    message: "FETCH_SUCCESS",
    data: { items: decryptedItems, pagination },
    status: 200,
  });
});

export const changeStatus = asyncHandler(async (req, res, next) => {
  const { id } = req.params;
  const { status, notes } = req.body;

  const request = await db.findOne({
    model: "course_purchase_request",
    where: { id },
    include: {
      student: {
        include: {
          user: true,
        },
      },
    },
  });

  if (!request) {
    return errorResponse({
      req,
      next,
      message: "COURSE_PURCHASE_REQUEST_NOT_FOUND",
      status: 404,
    });
  }

  if (request.status !== "pending") {
    return errorResponse({
      req,
      next,
      message: "REQUEST_ALREADY_PROCESSED",
      status: 400,
    });
  }

  let updated;
  await db.transaction(async (tx) => {
    if (status === "approved" && request.studentId) {
      await tx.upsertOne({
        model: "CoursePurchase",
        where: {
          studentId_courseId: {
            studentId: request.studentId,
            courseId: request.courseId,
          },
        },
        create: { studentId: request.studentId, courseId: request.courseId },
        update: {},
      });

      const studentRecord = await tx.findOne({
        model: "student",
        where: { id: request.studentId },
        select: { user_id: true },
      });

      if (studentRecord?.user_id) {
        await tx.updateOne({
          model: "user",
          where: { id: studentRecord.user_id },
          data: {
            status: userStatus.active,
            confirmAt: new Date(),
          },
        });
      }
    }

    updated = await tx.updateOne({
      model: "course_purchase_request",
      where: { id },
      data: {
        status,
        ...(notes !== undefined && { notes }),
        ...(request.receipt_img && { receipt_img: null }),
      },
      include: requestInclude,
    });

    if (request.receipt_img) {
      try {
        const relativePath = request.receipt_img;
        const fullFilePath = relativePath.startsWith("src/")
          ? path.resolve(`./${relativePath}`)
          : path.resolve(`./src/${relativePath}`);

        if (fs.existsSync(fullFilePath)) {
          fs.unlinkSync(fullFilePath);
        }
      } catch (err) {
        console.error("[Delete Course Purchase Receipt Image Error]:", err);
      }
    }
  });

  return successResponse({
    res,
    req,
    message: "UPDATE_SUCCESS",
    data: updated,
    status: 200,
  });
});
