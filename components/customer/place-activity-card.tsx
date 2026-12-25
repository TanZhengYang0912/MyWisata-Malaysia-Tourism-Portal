"use client";

import type { ReactNode } from "react";
import { CardFrame } from "@/components/customer/card-frame";
import { LocalizedContent } from "@/components/customer/localized-content";
import type { PublicTranslationEntity } from "@/lib/content-translations/contract";

type PlaceActivityCardProps = {
  /** Only bookable products link; free and official items are not clickable. */
  href?: string;
  imageUrl: string | null;
  imageAlt: string;
  imageFallback: ReactNode;
  /** A static tag on the photo (e.g. Free Entry) for items with no detail page. */
  tag?: ReactNode;
  /** A ready-made photo label (e.g. a place's event count), used as given instead of `tag`. */
  topLeft?: ReactNode;
  /** Content along the photo's bottom edge (a place's nearest event). */
  photoBottom?: ReactNode;
  /** Clamp the description (place cards); left out, the full description shows. */
  descriptionLines?: 2;
  actions?: ReactNode;
  meta?: ReactNode;
  /** One muted line under the title. */
  line?: ReactNode;
  title: string;
  /** Left out (with no translation request) when blank. */
  description?: string;
  /** Title and description are translated when the entity supports it; descriptionField names the real source field. No titleField: the title shows as given. */
  translation?: { entityType: PublicTranslationEntity; entityId: string; titleField?: "name" | "title"; descriptionField?: "description" | "tagline" | "intro" };
  footer: ReactNode;
};

/** The Place-context card (a POI or a linked activity): photo left (45%, 4:3) from md up, stacked on phones, full description. */
export function PlaceActivityCard({ translation, title, description, descriptionLines, ...props }: PlaceActivityCardProps) {
  const sourceDescription = description?.trim() ? description : undefined;
  const clamp = (body: ReactNode) => (body && descriptionLines ? <span className="line-clamp-2">{body}</span> : body);
  const card = (text: string, control?: ReactNode, body: ReactNode = sourceDescription) => (
    <CardFrame
      layout="place"
      href={props.href}
      imageUrl={props.imageUrl}
      imageAlt={props.imageAlt}
      fallback={<div className="flex h-full w-full items-center justify-center bg-primary/10">{props.imageFallback}</div>}
      topLeft={props.topLeft ?? (props.tag && <span className="inline-flex items-center gap-1 rounded-full bg-card/95 px-2 py-1 text-[10px] font-bold text-primary">{props.tag}</span>)}
      photoBottom={props.photoBottom}
      actions={props.actions}
      meta={props.meta}
      title={text}
      titleControl={control}
      line={props.line}
      description={clamp(body)}
      footer={props.footer}
    />
  );

  if (!translation) return card(title);
  const translatedBody = sourceDescription && <LocalizedContent entityType={translation.entityType} entityId={translation.entityId} field={translation.descriptionField ?? "description"} sourceText={sourceDescription} />;
  if (!translation.titleField) return card(title, undefined, translatedBody);
  return (
    <LocalizedContent entityType={translation.entityType} entityId={translation.entityId} field={translation.titleField} sourceText={title}>
      {({ text, control }) => card(text, control, translatedBody)}
    </LocalizedContent>
  );
}
