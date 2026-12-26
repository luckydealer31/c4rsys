import { PhotoThumb } from "../inspections/Media";

/** The photos of a done work (customer's decision of 26.12.2026): seen by the employees. */
export function WorkPhotos({ photos = [], size = 72, onRemove }: { photos?: string[]; size?: number; onRemove?: (id: string) => void }) {
  if (photos.length === 0) return null;
  return (
    <div className="media-row">
      {photos.map((id) => (
        <PhotoThumb key={id} fileId={id} size={size} onRemove={onRemove ? () => onRemove(id) : undefined} />
      ))}
    </div>
  );
}
