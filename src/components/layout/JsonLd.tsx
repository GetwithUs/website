import type { JsonLdData } from "@/lib/json-ld";

/**
 * Structured data for search engines. The one sanctioned use of
 * dangerouslySetInnerHTML: the content is JSON built from typed objects, with
 * every `<` written as the JSON escape `\u003c`, so no text inside it can close
 * the script element ("</script>") or open a comment ("<!--"). JSON parsers read
 * the escape back as `<`, so the data itself is unchanged.
 */
export default function JsonLd({ data }: { data: JsonLdData }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }}
    />
  );
}
