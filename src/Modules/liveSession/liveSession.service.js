import * as db from "../../database/dbService.js";
import crypto from "node:crypto";
import { getNowUTC, toUTC } from "../../Utils/Date/time.js";
import { liveSessionsStatus } from "../../Utils/Enums/liveSessions.js";
import { generateJitsiToken } from "../../Utils/Token/jitsiToken.js";
import { createNotification } from "../Notifications/notifications.service.js";

const generateLiveRoomName = () =>
  `live-${Date.now().toString(36)}-${crypto.randomBytes(4).toString("hex")}`;

export const createLiveSession = async ({
  planId,
  userId,
  stageId,
  startAt,
  title,
}) => {
  const [plan, stage] = await Promise.all([
    db.findFirst({
      model: "plan",
      where: {
        id: planId,
      },
    }),
    db.findFirst({
      model: "stage",
      where: {
        id: stageId,
      },
    }),
  ]);
  if (!plan) {
    const error = new Error("PLAN_NOT_FOUND");
    error.cause = 404;
    error.isMessageKey = true;
    throw error;
  }

  if (!stage) {
    const error = new Error("STAGE_NOT_FOUND");
    error.cause = 404;
    error.isMessageKey = true;
    throw error;
  }

  const roomName = generateLiveRoomName();

  const parsedStartAt = startAt ? toUTC(startAt).toDate() : new Date();

  const liveSession = await db.create({
    model: "liveSession",
    data: {
      planId,
      userId,
      stageId,
      startAt: parsedStartAt,
      roomName,
      title,
      status: liveSessionsStatus.SCHEDULED,
    },
  });

  // Notify all students in target stage/plan
  try {
    const students = await db.findMany({
      model: "student",
      where: {
        stageId,
        ...(planId ? { planId } : {}),
      },
      select: { user_id: true },
    });

    const userIds = students.map((s) => s.user_id).filter(Boolean);
    if (userIds.length > 0) {
      await createNotification({
        userIds,
        type: "LIVE_SESSION_SCHEDULED",
        title_ar: `جلسة مباشرة جديدة: ${title}`,
        title_en: `New Live Session: ${title}`,
        message_ar: `تمت إضافة جلسة جديدة "${title}".`,
        message_en: `A new live session "${title}" has been scheduled.`,
      });
    }
  } catch (err) {
    console.error("Failed to send live session creation notification:", err);
  }

  return liveSession;
};

export const createRecurringLiveSessions = async ({
  planId,
  userId,
  stageId,
  sessions,
}) => {
  const [plan, stage] = await Promise.all([
    db.findFirst({
      model: "plan",
      where: { id: planId },
    }),
    db.findFirst({
      model: "stage",
      where: { id: stageId },
    }),
  ]);

  if (!plan) {
    const error = new Error("PLAN_NOT_FOUND");
    error.cause = 404;
    error.isMessageKey = true;
    throw error;
  }
  if (!stage) {
    const error = new Error("STAGE_NOT_FOUND");
    error.cause = 404;
    error.isMessageKey = true;
    throw error;
  }

  const sessionsData = sessions.map((session) => ({
    planId,
    userId,
    stageId,
    startAt: session.startAt ? toUTC(session.startAt).toDate() : new Date(),
    roomName: generateLiveRoomName(),
    title: session.title || "",
    status: liveSessionsStatus.SCHEDULED,
  }));

  const createdSessions = [];
  await db.transaction(async (tx) => {
    for (const data of sessionsData) {
      const created = await tx.create({
        model: "liveSession",
        data,
      });
      createdSessions.push(created);
    }
  });

  try {
    const students = await db.findMany({
      model: "student",
      where: {
        stageId,
        ...(planId ? { planId } : {}),
      },
      select: { user_id: true },
    });
    const userIds = students.map((student) => student.user_id).filter(Boolean);

    if (userIds.length > 0) {
      await createNotification({
        userIds,
        type: "LIVE_SESSION_SCHEDULED",
        title_ar: "جلسات مباشرة جديدة",
        title_en: "New Live Sessions",
        message_ar: `تمت إضافة ${createdSessions.length} جلسة مباشرة جديدة.`,
        message_en: `${createdSessions.length} new live sessions have been scheduled.`,
      });
    }
  } catch (err) {
    console.error("Failed to send live sessions creation notification:", err);
  }

  return createdSessions;
};

export const joinLiveSession = async ({ liveSessionId, userId }) => {
  const liveSession = await db.findFirst({
    model: "liveSession",
    where: { id: liveSessionId },
  });
  if (!liveSession) {
    const error = new Error("LIVE_SESSION_NOT_FOUND");
    error.isMessageKey = true;
    throw error;
  }
  if (
    liveSession.status === liveSessionsStatus.ENDED ||
    liveSession.status === liveSessionsStatus.CANCELLED
  ) {
    const error = new Error("LIVE_SESSION_ENDED");
    error.isMessageKey = true;
    throw error;
  }

  const requester = await db.findFirst({
    model: "user",
    where: { id: userId },
    include: {
      role: true,
    },
  });
  if (!requester) {
    const error = new Error("USER_NOT_FOUND");
    error.isMessageKey = true;
    throw error;
  }

  const isOwner = liveSession.userId === userId;
  let isModerator = false;
  let studentRecord = null;

  if (isOwner) {
    isModerator = true;
  } else {
    studentRecord = await db.findFirst({
      model: "student",
      where: {
        user_id: userId,
        planId: liveSession.planId,
        stageId: liveSession.stageId,
      },
    });
    if (!studentRecord) {
      const error = new Error(
        "YOU_ARE_NOT_AUTHORIZED_TO_JOIN_THIS_LIVE_SESSION",
      );
      error.isMessageKey = true;
      throw error;
    }
    if (!studentRecord.planId) {
      const error = new Error("STUDENT_PLAN_NOT_FOUND");
      error.isMessageKey = true;
      throw error;
    }

    if (studentRecord.planId !== liveSession.planId) {
      const error = new Error(
        "YOU_ARE_NOT_AUTHORIZED_TO_JOIN_THIS_LIVE_SESSION",
      );
      error.isMessageKey = true;
      throw error;
    }

    const existingAttendance = await db.findFirst({
      model: "liveSessionAttendances",
      where: {
        liveSessionId: liveSession.id,
        studentId: studentRecord.id,
      },
    });

    if (!existingAttendance) {
      if (studentRecord.liveSessionsRemaining <= 0) {
        const error = new Error("LIVE_SESSIONS_LIMIT_REACHED");
        error.cause = 400;
        error.isMessageKey = true;
        throw error;
      }

      await db.create({
        model: "liveSessionAttendances",
        data: {
          liveSessionId: liveSession.id,
          studentId: studentRecord.id,
        },
      });

      await db.updateOne({
        model: "student",
        where: { id: studentRecord.id },
        data: {
          attendedLiveSessions: { increment: 1 },
          liveSessionsRemaining: { decrement: 1 },
        },
      });
    }
  }
  

  const token = generateJitsiToken({
    userId: requester.id,
    roomName: liveSession.roomName,
    userName: requester.name,
    userEmail: requester.email,
    isModerator,
  });

  return { token, roomName: liveSession.roomName };
};

export const getLiveSession = async ({ liveSessionId }) => {
  const liveSession = await db.findFirst({
    model: "liveSession",
    where: {
      id: liveSessionId,
    },
    include: {
      plan: true,
      stage: true,
    },
  });
  if (!liveSession) {
    const error = new Error("LIVE_SESSION_NOT_FOUND");
    error.isMessageKey = true;
    throw error;
  }

  return liveSession;
};

export const getAllLiveSessions = async ({
  page,
  limit,
  search,
  stageId,
  planId,
  status,
}) => {
  const where = {};
  if (search) {
    where.title = {
      contains: search,
      mode: "insensitive",
    };
  }
  if (stageId) where.stageId = stageId;
  if (planId) where.planId = planId;
  if (status) where.status = status;

  const result = await db.findManyWithPaginationAndCount({
    model: "liveSession",
    where,
    page: Number(page) || 1,
    limit: Number(limit) || 10,
    orderBy: {
      startAt: "desc",
    },
    include: {
      plan: true,
      stage: true,
    },
  });
  return result;
};

export const deleteLiveSession = async ({ liveSessionId }) => {
  const liveSession = await db.findFirst({
    model: "liveSession",
    where: {
      id: liveSessionId,
    },
  });
  if (!liveSession) {
    const error = new Error("LIVE_SESSION_NOT_FOUND");
    error.isMessageKey = true;
    throw error;
  }
  if (liveSession.status === liveSessionsStatus.LIVE) {
    const error = new Error("LIVE_SESSION_CANNOT_BE_DELETED");
    error.isMessageKey = true;
    throw error;
  }
  return await db.deleteOne({
    model: "liveSession",
    where: {
      id: liveSessionId,
    },
  });
};

export const startLiveSession = async ({ liveSessionId, userId }) => {
  const liveSession = await db.findFirst({
    model: "liveSession",
    where: {
      id: liveSessionId,
    },
  });
  if (!liveSession) {
    const error = new Error("LIVE_SESSION_NOT_FOUND");
    error.isMessageKey = true;
    throw error;
  }
  if (liveSession.userId !== userId) {
    const error = new Error(
      "YOU_ARE_NOT_AUTHORIZED_TO_START_THIS_LIVE_SESSION",
    );
    error.isMessageKey = true;
    throw error;
  }
  if (liveSession.status === liveSessionsStatus.LIVE) {
    const error = new Error("LIVE_SESSION_ALREADY_STARTED");
    error.isMessageKey = true;
    throw error;
  }
  if (
    liveSession.status === liveSessionsStatus.ENDED ||
    liveSession.status === liveSessionsStatus.CANCELLED
  ) {
    const error = new Error("LIVE_SESSION_ENDED");
    error.isMessageKey = true;
    throw error;
  }

  const updatedLiveSession = await db.updateOne({
    model: "liveSession",
    where: { id: liveSessionId },
    data: {
      status: liveSessionsStatus.LIVE,
    },
  });

  try {
    const students = await db.findMany({
      model: "student",
      where: {
        stageId: liveSession.stageId,
        ...(liveSession.planId ? { planId: liveSession.planId } : {}),
      },
      select: { user_id: true },
    });

    const userIds = students.map((s) => s.user_id).filter(Boolean);
    if (userIds.length > 0) {
      await createNotification({
        userIds,
        type: "LIVE_SESSION_STARTED",
        title_ar: `بدأت الجلسة المباشرة الآن!`,
        title_en: `Live Session Started!`,
        message_ar: `بدأت الجلسة المباشرة "${liveSession.title}". انضم الآن!`,
        message_en: `The live session "${liveSession.title}" has started. Join now!`,
      });
    }
  } catch (err) {
    console.error("Failed to send live session started notification:", err);
  }

  return updatedLiveSession;
};

export const updateLiveSession = async ({
  liveSessionId,
  userId,
  planId,
  stageId,
  startAt,
  title,
  status,
}) => {
  const liveSession = await db.findFirst({
    model: "liveSession",
    where: {
      id: liveSessionId,
    },
  });
  console.log({ liveSession });

  if (!liveSession) {
    const error = new Error("LIVE_SESSION_NOT_FOUND");
    error.isMessageKey = true;
    throw error;
  }
  if (liveSession.userId !== userId) {
    const error = new Error(
      "YOU_ARE_NOT_AUTHORIZED_TO_UPDATE_THIS_LIVE_SESSION",
    );
    error.isMessageKey = true;
    throw error;
  }
  const allowedStatuses = [
    liveSessionsStatus.SCHEDULED,
    liveSessionsStatus.LIVE,
    liveSessionsStatus.ENDED,
  ];

  if (!allowedStatuses.includes(liveSession.status)) {
    const error = new Error("LIVE_SESSION_CANNOT_BE_UPDATED");
    error.isMessageKey = true;
    throw error;
  }
  if (planId) {
    const plan = await db.findFirst({
      model: "plan",
      where: {
        id: planId,
      },
    });
    if (!plan) {
      const error = new Error("PLAN_NOT_FOUND");
      error.isMessageKey = true;
      throw error;
    }
  }

  if (stageId) {
    const stage = await db.findFirst({
      model: "stage",
      where: {
        id: stageId,
      },
    });
    if (!stage) {
      const error = new Error("STAGE_NOT_FOUND");
      error.isMessageKey = true;
      throw error;
    }
  }
  if (status) {
    const allowedStatus = [
      liveSessionsStatus.SCHEDULED,
      liveSessionsStatus.CANCELLED,
      liveSessionsStatus.LIVE,
      liveSessionsStatus.COMPLETED,
    ];
    if (!allowedStatus.includes(status)) {
      const error = new Error("INVALID_STATUS");
      error.isMessageKey = true;
      throw error;
    }
  }
  const updatedLiveSession = await db.updateOne({
    model: "liveSession",
    where: { id: liveSessionId },
    data: {
      ...(planId && { planId }),
      ...(stageId && { stageId }),
      ...(startAt && { startAt: toUTC(startAt).toDate() }),
      ...(title && { title }),
      ...(status && { status }),
    },
  });
  return updatedLiveSession;
};

export const endLiveSession = async ({ liveSessionId, userId }) => {
  const liveSession = await db.findFirst({
    model: "liveSession",
    where: {
      id: liveSessionId,
    },
  });
  if (!liveSession) {
    const error = new Error("LIVE_SESSION_NOT_FOUND");
    error.isMessageKey = true;
    throw error;
  }
  if (liveSession.userId !== userId) {
    const error = new Error("YOU_ARE_NOT_AUTHORIZED_TO_END_THIS_LIVE_SESSION");
    error.isMessageKey = true;
    throw error;
  }
  if (
    liveSession.status === liveSessionsStatus.ENDED ||
    liveSession.status === liveSessionsStatus.CANCELLED
  ) {
    const error = new Error("LIVE_SESSION_ALREADY_ENDED_OR_CANCELLED");
    error.isMessageKey = true;
    throw error;
  }

  const updatedLiveSession = await db.updateOne({
    model: "liveSession",
    where: {
      id: liveSessionId,
    },
    data: {
      status: liveSessionsStatus.ENDED,
      endAt: new Date(),
    },
  });
  return updatedLiveSession;
};

export const getStudentUpcomingLiveSessions = async ({
  userId,
  page,
  limit,
  search,
}) => {
  const student = await db.findFirst({
    model: "student",
    where: { user_id: userId },
  });

  if (!student) {
    const error = new Error("STUDENT_NOT_FOUND");
    error.isMessageKey = true;
    throw error;
  }

  if (!student.stageId) {
    const error = new Error("STUDENT_HAS_NO_STAGE");
    error.isMessageKey = true;
    throw error;
  }

  const startOfToday = getNowUTC().startOf("day").toDate();

  const where = {
    stageId: student.stageId,
    ...(student.planId ? { planId: student.planId } : {}),
    OR: [
      { status: liveSessionsStatus.LIVE },
      {
        status: liveSessionsStatus.SCHEDULED,
        startAt: { gte: startOfToday },
      },
    ],
  };

  if (search) {
    where.title = {
      contains: search,
      mode: "insensitive",
    };
  }

  const result = await db.findManyWithPaginationAndCount({
    model: "liveSession",
    where,
    page: Number(page) || 1,
    limit: Number(limit) || 10,
    orderBy: {
      startAt: "asc",
    },
    include: {
      plan: true,
      stage: true,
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
  });

  return result;
};


export const getStudentNextLiveSession = async ({ userId }) => {
  const student = await db.findFirst({
    model: "student",
    where: { user_id: userId },
  });

  if (!student) {
    const error = new Error("STUDENT_NOT_FOUND");
    error.isMessageKey = true;
    throw error;
  }

  if (!student.stageId) {
    const error = new Error("STUDENT_HAS_NO_STAGE");
    error.isMessageKey = true;
    throw error;
  }

  const startOfToday = getNowUTC().startOf("day").toDate();

  const baseWhere = {
    stageId: student.stageId,
    ...(student.planId ? { planId: student.planId } : {}),
  };

  // 1. Prioritize a currently LIVE session
  let nextLiveSession = await db.findFirst({
    model: "liveSession",
    where: {
      ...baseWhere,
      status: liveSessionsStatus.LIVE,
    },
    orderBy: {
      startAt: "asc",
    },
    include: {
      plan: true,
      stage: true,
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
  });

  // 2. If no LIVE session, fetch the next SCHEDULED session starting from start of today
  if (!nextLiveSession) {
    nextLiveSession = await db.findFirst({
      model: "liveSession",
      where: {
        ...baseWhere,
        status: liveSessionsStatus.SCHEDULED,
        startAt: { gte: startOfToday },
      },
      orderBy: {
        startAt: "asc",
      },
      include: {
        plan: true,
        stage: true,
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
    });
  }

  return nextLiveSession;
};
