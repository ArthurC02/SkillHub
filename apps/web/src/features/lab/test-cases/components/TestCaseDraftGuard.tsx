import { createContext, useContext, useLayoutEffect } from "react";

export type DraftRegistration = (fieldId: string, dirty: boolean) => void;

export const DraftRegistrationContext = createContext<DraftRegistration | null>(null);

export function useTestCaseDraft(fieldId: string, dirty: boolean) {
  const register = useContext(DraftRegistrationContext);
  useLayoutEffect(() => {
    if (!register || !dirty) return;
    register(fieldId, true);
    return () => register(fieldId, false);
  }, [register, fieldId, dirty]);
}
