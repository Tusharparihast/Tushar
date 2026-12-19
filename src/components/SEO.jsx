
const SITE_URL = "https://tushar.info.np";

export default function SEO({
  title,
  description,
  path = "/",
  image,
  type = "website",
}) {
  const canonicalUrl = new URL(path, SITE_URL).toString();

  const imageUrl = image
    ? new URL(image.startsWith("/") ? image : `/${image}`, SITE_URL).toString()
    : null;

  return (
    <>
      <title>{title}</title>

      <meta name="description" content={description} />
      <meta name="robots" content="index, follow" />

      <link rel="canonical" href={canonicalUrl} />

      {/* Open Graph */}
      <meta property="og:type" content={type} />
      <meta property="og:title" content={title} />
      <meta property="og:description" content={description} />
      <meta property="og:url" content={canonicalUrl} />
      <meta property="og:site_name" content="Tushar Parihast Portfolio" />

      {imageUrl && (
        <meta property="og:image" content={imageUrl} />
      )}

      {/* Twitter / X */}
      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:title" content={title} />
      <meta name="twitter:description" content={description} />

      {imageUrl && (
        <meta name="twitter:image" content={imageUrl} />
      )}
    </>
  );
}
