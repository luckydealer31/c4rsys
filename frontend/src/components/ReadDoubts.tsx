import { useTranslation } from "react-i18next";

/** What the server could not make agree in a document that was read: a VIN that does not add up, a
 * number unlike the machine-readable zone of a passport. */
export type ReadDoubt = { field: string; code: string; value: string };

export function ReadDoubts({ doubts }: { doubts: ReadDoubt[] }) {
  const { t } = useTranslation();
  if (doubts.length === 0) return null;
  return (
    <div className="alert warn small" role="status" data-testid="read-doubts" style={{ maxWidth: 760 }}>
      {doubts.map((d) => (
        <div key={d.code + d.field}>
          {t(`read_doubts.${d.code.startsWith("mrz_") ? `${d.code}_${d.field}` : d.code}`, { value: d.value })}
        </div>
      ))}
    </div>
  );
}
