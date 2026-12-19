import Joi from "joi";
import { generalFields } from "../../Utils/GeneralFields/index.js";

export const registeritonSchema = {
  body: Joi.object()
    .keys({
      name: generalFields.name.required(),
      phone: generalFields.phone.optional().allow("", null),
      codeCountry: generalFields.codeCountry.optional().allow("", null),
      email: generalFields.email.optional().allow("", null),
      stageId: generalFields.id.messages({
        "string.base": "STAGE_ID_MUST_BE_STRING",
        "string.empty": "STAGE_ID_CANNOT_BE_EMPTY",
        "string.pattern.base": "STAGE_ID_MUST_BE_VALID_ID",
        "any.required": "STAGE_ID_REQUIRED",
      }).required(),
      rankId: generalFields.id.messages({
        "string.base": "RANK_ID_MUST_BE_STRING",
        "string.empty": "RANK_ID_CANNOT_BE_EMPTY",
        "string.pattern.base": "RANK_ID_MUST_BE_VALID_ID",
        "any.required": "RANK_ID_REQUIRED",
      }).required(),
      password: generalFields.password.required(),
      age: generalFields.studentAge,
      birth_date: generalFields.birth_date,
      gender: generalFields.gender.required(),
      country: generalFields.country.required(),
      parentNumber: generalFields.phone.optional().allow("",null),
      timezone: generalFields.timezone,
      plan_id: generalFields.id
        .messages({
          "string.pattern.base": "VALID_PLAN_ID",
          "any.required": "PLAN_ID_REQUIRED",
          "string.empty": "PLAN_ID_REQUIRED",
        })
        .optional(),
    })
    .or("age", "birth_date")
    .messages({ "object.missing": "AGE_OR_BIRTH_DATE_REQUIRED" })
    .required(),
};
export const loginSchema = {
  body: Joi.object()
    .keys({
      username: Joi.alternatives()
        .try(
          Joi.string().trim().email({ tlds: false }),
          generalFields.phone,
        )
        .required()
        .messages({
          "alternatives.match": "VALID_EMAIL_OR_PHONE",
          "alternatives.types": "VALID_EMAIL_OR_PHONE",
          "any.required": "MISSING_CREDENTIALS",
        }),
      password: generalFields.password.required(),
    })
    .required(),
};
export const googleSignupSchema = {
  body: Joi.object()
    .keys({
      idToken: generalFields.idToken.required(),
    })
    .required(),
};
export const googleLoginSchema = {
  body: Joi.object()
    .keys({
      idToken: generalFields.idToken.required(),
      provider: generalFields.provider.required(),
    })
    .required(),
};
export const verifiyCodeSchema = {
  body: Joi.object()
    .keys({
      phone: generalFields.phone.required(),
      codeCountry: generalFields.codeCountry.optional(),
      email: generalFields.email.optional(),
      otp: generalFields.otp.required(),
    })
    .required(),
};
export const forgetPasswordSchema = {
  body: Joi.object()
    .keys({
      phone: generalFields.phone.required(),
      codeCountry: generalFields.codeCountry.optional(),
      email: generalFields.email.optional(),
    })
    .required(),
};
export const resendOtpSchema = {
  body: Joi.object()
    .keys({
      phone: generalFields.phone.required(),
      codeCountry: generalFields.codeCountry.optional(),
      email: generalFields.email.optional(),
    })
    .required(),
};
export const resetPasswordSchema = {
  body: Joi.object()
    .keys({
      phone: generalFields.phone.required(),
      codeCountry: generalFields.codeCountry.optional(),
      email: generalFields.email.optional(),
      otp: generalFields.otp.required(),
      password: generalFields.password.required(),
      confirm: generalFields.confirmPassword.required(),
    })
    .required(),
};

