import Image from "next/image";
import Link from "next/link";
import { formatDate } from "@/lib/dates";
import type { BlogPostView } from "@/features/blog/types";

/**
 * Plain server-rendered post card. Hover changes colour only; no transforms or reveals.
 * The whole card is one link named by its own text, with the site's focus ring (the link,
 * not the card, clips the cover so the ring is not cut off). No cover, no image block.
 */
export default function PostCard({ post }: { post: BlogPostView }) {
  const date = post.publishedAt ?? post.createdAt;

  return (
    <article className="group flex h-full flex-col rounded-card border border-line bg-card">
      <Link
        href={`/blog/${post.slug}`}
        className="flex flex-1 flex-col overflow-hidden rounded-card text-ink hover:text-accent focus-visible:text-accent"
      >
        {post.coverImageUrl ? (
          <div className="relative aspect-[16/9] w-full overflow-hidden bg-bg-soft">
            <Image
              src={post.coverImageUrl}
              alt=""
              fill
              sizes="(max-width: 767px) 100vw, (max-width: 1100px) 50vw, 33vw"
              className="object-cover"
            />
          </div>
        ) : null}
        <div className="flex flex-1 flex-col gap-3 p-5">
          <p className="type-small text-muted">{formatDate(date)}</p>
          <h3 className="type-h4 font-semibold leading-snug text-current">{post.title}</h3>
          {post.excerpt ? (
            <p className="line-clamp-3 text-[0.98rem] leading-relaxed text-body">{post.excerpt}</p>
          ) : null}
          {post.tags.length ? (
            <p className="mt-auto type-small text-muted">{post.tags.slice(0, 3).join(" · ")}</p>
          ) : null}
        </div>
      </Link>
    </article>
  );
}
