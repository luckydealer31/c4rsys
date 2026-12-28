import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { api } from "../../api/client";
import { Icon } from "../../components/icons";

/** The way to the documents uploaded without a place, beside the bell (ТЗ § 25.9.4, stage 5;
 * PROPOSAL): no tab of a section holds it, since the document may belong to any of them. Hidden
 * while the reading is not connected and nothing waits. */
export function UploadButton({ cmp }: { cmp: string }) {
  const { t } = useTranslation();
  const query = useQuery({
    queryKey: ["inbox", cmp, "count"],
    queryFn: () => api<{ available: boolean; waiting: number }>(`/c/${cmp}/inbox?count=1`),
    refetchInterval: 60_000,
    retry: false,
  });
  const waiting = query.data?.waiting ?? 0;
  if (!query.data?.available && !waiting) return null;
  const label = waiting ? t("inbox.title_count", { n: waiting }) : t("inbox.title");
  return (
    <Link to={`/c/${cmp}/upload`} className="upload-link" aria-label={label} title={label}>
      <Icon name="upload" size={22} />
      {waiting ? <span className="upload-count">{waiting > 99 ? "99+" : waiting}</span> : null}
    </Link>
  );
}
