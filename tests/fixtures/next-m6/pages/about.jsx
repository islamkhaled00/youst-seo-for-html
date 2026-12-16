import Head from 'next/head';
import { pagesProps } from '@rankmadar/adapters';
import { metadataSource } from '../rankmadar.mjs';

// SSG + ISR: built once, revalidated every 30s.
export async function getStaticProps(ctx) {
  const source = await metadataSource();
  return pagesProps({ source, revalidate: 30 })(Object.assign({}, ctx, { asPath: '/about/' }));
}

export default function About({ rankmadar }) {
  return (<main><h1>About</h1>
    <Head><title>{rankmadar.title}</title>
      <meta name="description" content={rankmadar.description || ''} />
      {rankmadar.canonical ? <link rel="canonical" href={rankmadar.canonical} /> : null}
      {rankmadar.jsonLd ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: rankmadar.jsonLd }} /> : null}
    </Head>
    <p>Statically generated page with ISR.</p></main>);
}
