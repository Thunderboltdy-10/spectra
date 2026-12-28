import { presentWork, type PresentedWorkType } from "../artifacts/presentation";

/** The colour an artifact of this type is drawn in. */
export const cardLook = (type: PresentedWorkType) => (presentWork(type) ?? presentWork("resource")).color;
