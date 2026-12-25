import { describe, expect, it } from "vitest";
import LoopVideo from "@/components/ui/LoopVideo";
import { render } from "./render";

describe("LoopVideo", () => {
  it("renders only the lazy poster on the server; the video is added on screen", () => {
    const html = render(
      <LoopVideo
        src="/animations/clip.mp4"
        poster="/animations/clip.webp"
        width={800}
        height={450}
        caption="A caption"
      />,
    );
    expect(html).toContain('src="/animations/clip.webp"');
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('width="800"');
    expect(html).toContain('height="450"');
    expect(html).not.toContain("<video");
    expect(html).not.toContain("clip.mp4");
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain("A caption");
  });
});
