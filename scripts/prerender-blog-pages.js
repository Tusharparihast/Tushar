
import fs from 'node:fs';
import path from 'node:path';

const SITE_URL = 'https://tushar.info.np';
const DIST_DIR = path.resolve('dist');
const BLOG_DATA_PATH = path.resolve('src/data/blogsData.json');

const blogs = JSON.parse(fs.readFileSync(BLOG_DATA_PATH, 'utf8'));

const template = fs.readFileSync(
  path.join(DIST_DIR, 'index.html'),
  'utf8'
);

const escapeHtml = (value = '') =>
  String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);

const publishedBlogs = blogs.filter(
  (blog) => blog.id && blog.title && blog.content?.trim()
);

for (const blog of publishedBlogs) {
  const articleUrl = `${SITE_URL}/blog/${blog.id}`;
  const description = blog.subtitle || blog.title;

  const imageUrl = blog.image
    ? new URL(
        blog.image.startsWith('/') ? blog.image : `/${blog.image}`,
        SITE_URL
      ).toString()
    : undefined;

  const structuredData = {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    '@id': `${articleUrl}#blogposting`,
    headline: blog.title,
    description,
    url: articleUrl,
    mainEntityOfPage: {
      '@type': 'WebPage',
      '@id': articleUrl,
    },
    author: {
      '@type': 'Person',
      name: blog.author || 'Tushar Parihast',
      url: SITE_URL,
    },
    ...(imageUrl && { image: imageUrl }),
    ...(blog.tags?.length && { keywords: blog.tags }),
    inLanguage: 'en',
    isPartOf: {
      '@type': 'WebSite',
      '@id': `${SITE_URL}/#website`,
    },
  };

  // Remove homepage-specific metadata before inserting article metadata.
  let articleHtml = template
    .replace(/<title>[\s\S]*?<\/title>/i, '')
    .replace(/<meta\s+name="description"[^>]*>/i, '')
    .replace(/<link\s+rel="canonical"[^>]*>/i, '')
    .replace(/<meta\s+property="og:type"[^>]*>/i, '')
    .replace(/<meta\s+property="og:title"[^>]*>/i, '')
    .replace(/<meta\s+property="og:description"[^>]*>/i, '')
    .replace(/<meta\s+property="og:url"[^>]*>/i, '')
    .replace(/<meta\s+name="twitter:card"[^>]*>/i, '')
    .replace(/<meta\s+name="twitter:title"[^>]*>/i, '')
    .replace(/<meta\s+name="twitter:description"[^>]*>/i, '');

  const metadata = `
    <title>${escapeHtml(blog.title)} | Tushar Parihast</title>
    <meta name="description" content="${escapeHtml(description)}" />
    <link rel="canonical" href="${articleUrl}" />

    <meta property="og:type" content="article" />
    <meta property="og:title" content="${escapeHtml(blog.title)}" />
    <meta property="og:description" content="${escapeHtml(description)}" />
    <meta property="og:url" content="${articleUrl}" />
    ${imageUrl ? `<meta property="og:image" content="${escapeHtml(imageUrl)}" />` : ''}

    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeHtml(blog.title)}" />
    <meta name="twitter:description" content="${escapeHtml(description)}" />
    ${imageUrl ? `<meta name="twitter:image" content="${escapeHtml(imageUrl)}" />` : ''}

    <script type="application/ld+json">${JSON.stringify(structuredData).replace(/</g, '\\u003c')}</script>
  `;

  articleHtml = articleHtml.replace(
    '</head>',
    `${metadata}\n  </head>`
  );

  const outputDirectory = path.join(DIST_DIR, 'blog', blog.id);

  fs.mkdirSync(outputDirectory, { recursive: true });

  fs.writeFileSync(
    path.join(outputDirectory, 'index.html'),
    articleHtml,
    'utf8'
  );

  console.log(`Prerendered: /blog/${blog.id}`);
}

console.log(`\nSuccessfully generated ${publishedBlogs.length} blog pages.`);
