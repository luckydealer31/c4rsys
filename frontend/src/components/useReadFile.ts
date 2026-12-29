import { useCallback, useEffect, useRef } from "react";

import { api } from "../api/client";

/** The file put into a form only to be read (customer's decision of 29.12.2026): it is removed when
 * another one takes its place or the form is left, unless the form has been saved — then the
 * server keeps or removes it by the choice of the employee. */
export function useReadFile(companyId: string): { hold: (fileId: string) => void; saved: () => void } {
  const held = useRef("");
  const left = useRef(false);
  const drop = useCallback(
    (fileId: string) => {
      if (!fileId) return;
      // The employee need not know of a failure: nothing of the form depends on it.
      api(`/c/${companyId}/recognitions/files/${fileId}/discard`, {
        method: "POST",
        body: {},
        idempotencyKey: crypto.randomUUID(),
      }).catch(() => undefined);
    },
    [companyId],
  );
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
      drop(held.current);
      held.current = "";
    };
  }, [drop]);
  const hold = useCallback(
    (fileId: string) => {
      drop(held.current);
      held.current = "";
      // Uploaded after the form was left.
      if (left.current) drop(fileId);
      else held.current = fileId;
    },
    [drop],
  );
  const saved = useCallback(() => {
    held.current = "";
  }, []);
  return { hold, saved };
}
