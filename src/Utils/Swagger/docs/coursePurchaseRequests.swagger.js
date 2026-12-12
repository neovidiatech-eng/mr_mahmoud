export const coursePurchaseRequestsPaths = {
  "/course-purchase-requests": {
    get: {
      tags: ["Course Purchase Requests"],
      summary: "Get all course purchase requests",
      security: [{ bearerAuth: [] }],
      parameters: [
        { name: "status", in: "query", schema: { type: "string", enum: ["pending", "approved", "rejected"] } },
        { name: "page", in: "query", schema: { type: "integer", minimum: 1 } },
        { name: "limit", in: "query", schema: { type: "integer", minimum: 1 } }
      ],
      responses: { 200: { description: "Course purchase requests retrieved." } }
    },
    post: {
      tags: ["Course Purchase Requests"],
      summary: "Submit course purchase request (Guest or Logged-in Student)",
      description: "Logged-in students send Bearer token + courseId/courseIds (+ optional receipt image/notes). Guests without token must provide name, phone, password, and courseId/courseIds.",
      security: [{ bearerAuth: [] }],
      requestBody: {
        required: true,
        content: {
          "multipart/form-data": {
            schema: {
              type: "object",
              properties: {
                courseId: { type: "string", format: "uuid", description: "Single course ID (required if courseIds is omitted)" },
                courseIds: { type: "array", items: { type: "string", format: "uuid" }, description: "Array of course IDs for cart purchases (required if courseId is omitted)" },
                name: { type: "string", example: "Ahmed Ali", description: "Purchaser name (required for guests only)" },
                phone: { type: "string", example: "01000000000", description: "Purchaser phone number (required for guests only)" },
                password: { type: "string", format: "password", example: "Password@123", description: "Account password (required for guests only)" },
                confirmPassword: { type: "string", format: "password", example: "Password@123", description: "Confirm password (optional, for guests)" },
                email: { type: "string", format: "email", example: "ahmed@example.com", description: "Purchaser email address (optional)" },
                rankId: { type: "string", format: "uuid", description: "Educational rank ID (optional)" },
                parentPhone: { type: "string", example: "01100000000", description: "Parent phone number (optional)" },
                notes: { type: "string", description: "Additional notes" },
                image: { type: "string", format: "binary", description: "Payment receipt proof image (optional)" }
              }
            }
          },
          "application/json": {
            schema: {
              type: "object",
              properties: {
                courseId: { type: "string", format: "uuid" },
                courseIds: { type: "array", items: { type: "string", format: "uuid" } },
                name: { type: "string", example: "Ahmed Ali", description: "Required for guests only" },
                phone: { type: "string", example: "01000000000", description: "Required for guests only" },
                password: { type: "string", format: "password", example: "Password@123", description: "Required for guests only" },
                confirmPassword: { type: "string", format: "password", example: "Password@123" },
                email: { type: "string", format: "email", example: "ahmed@example.com", description: "Optional" },
                rankId: { type: "string", format: "uuid" },
                parentPhone: { type: "string", example: "01100000000" },
                notes: { type: "string" }
              }
            }
          }
        }
      },
      responses: {
        201: { description: "Request submitted successfully." },
        400: { description: "Validation error or EMAIL_OR_PHONE_ALREADY_REGISTERED_PLEASE_LOGIN (with details.requiresLogin)." },
        401: { description: "Invalid or expired Bearer token." }
      }
    }
  },
  "/course-purchase-requests/{id}/status": {
    patch: {
      tags: ["Course Purchase Requests"],
      summary: "Update purchase request status (Approve / Reject)",
      security: [{ bearerAuth: [] }],
      parameters: [
        { name: "id", in: "path", required: true, schema: { type: "string" } }
      ],
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "object",
              required: ["status"],
              properties: {
                status: { type: "string", enum: ["approved", "rejected"] },
                notes: { type: "string" }
              }
            }
          }
        }
      },
      responses: { 200: { description: "Status updated." } }
    }
  }
};
