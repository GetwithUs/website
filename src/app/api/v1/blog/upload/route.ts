import type { NextRequest } from "next/server";
import { uploadImage } from "@/server/image-upload";

/** Admin only. Stores a blog image (cover or inline) in this site's Blob store and returns `{ url }`. */
export async function POST(request: NextRequest) {
  return uploadImage(request, "blog");
}
