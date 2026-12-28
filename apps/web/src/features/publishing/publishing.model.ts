import type { PublishingRefusalReasonEnum } from "@skillhub/api-client-ts";
import { PublishSkillBodyNameMaxLength } from "@skillhub/api-client-ts/limits";
import {
  ApiError,
  isNotFound,
  isWriteResultUnknown,
  userFacingReason,
} from "../../core/api/client";
import type { SkillDetail } from "../../core/api/types";
import { packagingGate } from "../packaging";

export { DECLARABLE_LICENSES } from "./owner-publication.model";

export type PublishingRefusalReason = Extract<
  PublishingRefusalReasonEnum,
  | "no_publisher"
  | "already_registered"
  | "name_taken"
  | "name_held"
  | "name_is_permanent"
  | "name_shape"
  | "name_reserved"
  | "license_hold"
  | "not_redistributable"
  | "license_unknown"
  | "validation_blocked"
  | "rights_not_attested"
  | "license_not_declarable"
  | "held_for_evaluation"
>;

const NAME_SHAPE = `1～${PublishSkillBodyNameMaxLength} 字元，只能是小寫英文字母、數字與連字號（-），開頭與結尾必須是英數字，不能有連續兩個連字號。`;

export const PUBLISHING_REFUSAL_LABEL: Record<PublishingRefusalReason, string> = {
  no_publisher: "這個帳號還沒有註冊發佈者名稱；先在「發佈者名稱」註冊一個，才能發佈。",
  already_registered: "這個帳號已經有一個發佈者名稱了，一個帳號只能有一個，不能再註冊第二個。",
  name_taken: "這個名稱已經被別人取走了，換一個名稱再試一次。",
  name_held:
    "這個名稱屬於一個已刪除的小工具，刪除後 90 天內保留，免得舊連結指到別的內容；換一個名稱，或 90 天後再用。",
  name_is_permanent: "這個小工具已經用另一個名稱發佈過，名稱一經建立就不能更改。",
  name_shape: `名稱格式不對：${NAME_SHAPE}`,
  name_reserved: "這個名稱是保留字，用來避免冒充平台或上游供應商，換一個名稱再試一次。",
  license_hold: "這個小工具的內容因授權問題尚未釐清而被保留，所以不能發佈。",
  not_redistributable: "這個小工具的授權不允許再散布，所以不能發佈。",
  license_unknown: "沒有人確認過這個小工具可不可以再散布，未確認的授權視同不允許，所以不能發佈。",
  validation_blocked: "這一版的套件沒有通過規格驗證，所以不能發佈。",
  rights_not_attested:
    "這份內容是你自己帶進來的，或是平台依你的描述寫出來的；發佈之前要先聲明你有權散布它。",
  license_not_declarable:
    "只有平台依你的描述寫出來的小工具可以在發佈時選授權條款，而且要從清單裡選一個。",
  held_for_evaluation: "這一版是評估中的候選，還沒被採用，所以不能發佈；先在那一輪採用它，再發佈。",
};

export const PUBLISHER_NAME_RULE = `名稱規則：${NAME_SHAPE}`;

export const PUBLISHER_NAME_PERMANENT = "註冊之後這個名稱就是永久的：沒有改名的功能。";

export type PublishGateState = {
  needsAttestation: boolean;
  declaresLicense: boolean;
  disabledReason: string | undefined;
  cannotSubmit: boolean;
};

export function publishGateState(skill: SkillDetail, attested: boolean): PublishGateState {
  const redistValue = skill.redistribution?.value;
  const needsAttestation = redistValue === "self_supplied" || redistValue === "generated";
  const gate = packagingGate(skill);
  const blocked =
    gate === "license_hold" || gate === "not_redistributable" || gate === "license_unknown"
      ? gate
      : undefined;
  const disabledReason = blocked
    ? PUBLISHING_REFUSAL_LABEL[blocked]
    : needsAttestation && !attested
      ? "先勾選下面的聲明才能發佈。"
      : undefined;
  return {
    needsAttestation,
    declaresLicense: redistValue === "generated",
    disabledReason,
    cannotSubmit: Boolean(disabledReason),
  };
}

export function refusalReason(error: unknown): PublishingRefusalReason | undefined {
  if (!(error instanceof ApiError) || typeof error.body !== "object" || error.body === null) {
    return undefined;
  }
  const reason = (error.body as { reason?: unknown }).reason;
  return typeof reason === "string" && Object.hasOwn(PUBLISHING_REFUSAL_LABEL, reason)
    ? (reason as PublishingRefusalReason)
    : undefined;
}

export function refusalSentence(error: unknown): string | undefined {
  const reason = refusalReason(error);
  return reason ? PUBLISHING_REFUSAL_LABEL[reason] : undefined;
}

export function writeFailureSentence(error: unknown, action: string): string {
  const sentence = refusalSentence(error);
  if (sentence) return sentence;
  if (isWriteResultUnknown(error))
    return `尚未確認${action}是否已完成；上面的狀態已重新讀取，請先看過再決定要不要重送。`;
  if (isNotFound(error))
    return `${action}沒有成功：要用到的小工具、版本或發佈物已經不在了，重送也不會成功；重新整理頁面看看最新狀態。`;
  return `${action}沒有成功，可以再試一次。`;
}

const SERVER_WORDED_STATUSES = new Set([403, 409, 422]);

// Bundle and acquisition refusals carry reasons this table does not list
// (they are already Chinese from the server); a 500 here is not, so only the
// statuses that are always a deliberate refusal fall back to error.message.
export function acquisitionFailureSentence(error: unknown, fallback: string): string {
  const serverWords =
    error instanceof ApiError && error.status === 422 ? userFacingReason(error) : undefined;
  return serverWords ?? actionFailureSentence(error, fallback);
}

export function actionFailureSentence(error: unknown, fallback: string): string {
  const sentence = refusalSentence(error);
  if (sentence) return sentence;
  const serverWords =
    error instanceof ApiError && SERVER_WORDED_STATUSES.has(error.status)
      ? userFacingReason(error)
      : undefined;
  return serverWords ?? fallback;
}
