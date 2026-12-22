
const structuredData = [
  {
    "@context": "https://schema.org",
    "@type": "Person",
    "@id": "https://tushar.info.np/#person",
    name: "Tushar Parihast",
    url: "https://tushar.info.np/",
    jobTitle: "AI Engineer",
    description:
      "Artificial Intelligence undergraduate at Kathmandu University, interested in machine learning, computer vision, and AI automation.",
    sameAs: [
      "https://github.com/Tusharparihast",
      "https://www.linkedin.com/in/tushar-parihast-422107267/",
      "https://www.facebook.com/tushar.parihast.7",
      "https://www.instagram.com/tus_rparihast/"
    ],
    knowsAbout: [
      "Artificial Intelligence",
      "Machine Learning",
      "Computer Vision",
      "AI Automation",
      "Generative AI"
    ]
  },
  {
    "@context": "https://schema.org",
    "@type": "WebSite",
    "@id": "https://tushar.info.np/#website",
    name: "Tushar Parihast Portfolio",
    url: "https://tushar.info.np/",
    description:
      "Portfolio showcasing Tushar Parihast's work in artificial intelligence, machine learning, computer vision, and AI automation.",
    author: {
      "@id": "https://tushar.info.np/#person"
    }
  }
];

export default function HomeStructuredData() {
  return (
    <>
      {structuredData.map((data, index) => (
        <script
          key={index}
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify(data)
          }}
        />
      ))}
    </>
  );
}
