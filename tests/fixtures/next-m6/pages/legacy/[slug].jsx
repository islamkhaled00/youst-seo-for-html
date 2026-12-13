import Head from 'next/head';
import { pagesProps } from '@youst/adapters';
import { metadataSource } from '../../youst.mjs';

export async function getServerSideProps(ctx) {
  const source = await metadataSource();
  const url = '/legacy/' + ctx.params.slug + '/';
  return pagesProps({ source })(Object.assign({}, ctx, { asPath: url }));
}

export default function Legacy({ youst }) {
  return (<main><h1>Legacy page</h1>
    <Head><title>{youst.title}</title>
      <meta name="description" content={youst.description || ''} />
      {youst.canonical ? <link rel="canonical" href={youst.canonical} /> : null}
    </Head>
    <p>Pages Router page rendered from resolved metadata.</p></main>);
}
