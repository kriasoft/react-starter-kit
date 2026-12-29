/** @file Code shared by more than one workspace. */

export {
  EMAIL_OTP_ALLOWED_ATTEMPTS,
  EMAIL_OTP_EXPIRES_IN_SECONDS,
} from "./email-otp.js";
export { getSenderAddress } from "./email-sender.js";
export { MAX_ORGANIZATION_NAME_LENGTH } from "./organization-name.js";
export { getOrganizationSlugError } from "./organization-slug.js";
export { type PlanName, planLimits, PRO_TRIAL_DAYS } from "./plans.js";
export { MAX_USER_NAME_LENGTH } from "./user-name.js";
