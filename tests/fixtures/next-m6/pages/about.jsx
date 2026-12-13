import Head from 'next/head';
import { pagesProps } from '@youst/adapters';
import { metadataSource } from '../youst.mjs';

// SSG + ISR: built once, revalidated every 30s.
export async function getStaticProps(ctx) {
  const source = await metadataSource();
  return pagesProps({ source, revalidate: 30 })(Object.assign({}, ctx, { asPath: '/about/' }));
}

export default function About({ youst }) {
  return (<main><h1>About</h1>
    <Head><title>{youst.title}</title>
      <meta name="description" content={youst.description || ''} />
      {youst.canonical ? <link rel="canonical" href={youst.canonical} /> : null}
      {youst.jsonLd ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: youst.jsonLd }} /> : null}
    </Head>
    <p>Statically generated page with ISR.</p></main>);
}
