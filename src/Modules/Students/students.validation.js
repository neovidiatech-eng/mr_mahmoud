import Joi from "joi";
import { generalFields } from "../../Utils/GeneralFields/index.js";

export const createStudentSchema = {
  body: Joi.object().keys({
    name: generalFields.name.required(),
    email: generalFields.email.optional().allow("", null),
    password: generalFields.password.required(),
    phone: generalFields.phone.optional().allow("", null),
    phone_code: generalFields.codeCountry.optional().allow("", null),
    parentNumber:generalFields.phone.optional().allow("", null),
    country: generalFields.country.required(),
    planId: generalFields.id.not("",null)
      .messages({
        "string.base": "PLAN_ID_MUST_BE_STRING",
        "string.empty": "PLAN_ID_CANNOT_BE_EMPTY",
        "string.pattern.base": "PLAN_ID_MUST_BE_VALID_ID",
        "any.required": "PLAN_ID_REQUIRED",
      })
      .required(),
    age: generalFields.studentAge,
    birth_date: generalFields.birth_date,
    gender: generalFields.gender.required(),
    status: generalFields.status.optional(),
    rankId: generalFields.id,
    stageId: generalFields.id,
    startingCourseId: generalFields.id,
    startingLectureId: generalFields.id,
    type: generalFields.studentType.required(),
    image: Joi.string().optional().allow("", null),
    timezone: generalFields.timezone, // optional — fallback to default
  })
    .and("startingCourseId", "startingLectureId")
    .or("age", "birth_date")
    .messages({ "object.missing": "AGE_OR_BIRTH_DATE_REQUIRED" }),
};

export const updateStudentSchema = {
  params: Joi.object().keys({
    id: generalFields.id.required(),
  }),
  body: Joi.object()
    .keys({
      name: generalFields.name,
      username: Joi.string().min(3).max(64),
      password: generalFields.password,
      phone: generalFields.phone.optional().allow("", null),
      phone_code: generalFields.codeCountry.optional().allow("", null),
      parentNumber:generalFields.phone,
      country: generalFields.country,
      planId: generalFields.id,
      birth_date: generalFields.birth_date,
      age: generalFields.studentAge,
      gender: generalFields.gender,
      status: generalFields.status.optional(),
      rankId: generalFields.id,
      stageId: generalFields.id,
      timezone: generalFields.timezone,
      type: generalFields.studentType,
      image: Joi.string().optional().allow("", null),
      regenerateQr: Joi.boolean(),
      qrActive: Joi.boolean(),
    })
    .min(1)
    .messages({ "object.min": "VALIDATION_MIN_ONE_FIELD" }),
};

export const studentIdSchema = {
  params: Joi.object().keys({
    id: generalFields.id.required(),
  }),
};
