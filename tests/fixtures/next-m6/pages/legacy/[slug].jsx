import Head from 'next/head';
import { pagesProps } from '@rankmadar/adapters';
import { metadataSource } from '../../rankmadar.mjs';

export async function getServerSideProps(ctx) {
  const source = await metadataSource();
  const url = '/legacy/' + ctx.params.slug + '/';
  return pagesProps({ source })(Object.assign({}, ctx, { asPath: url }));
}

export default function Legacy({ rankmadar }) {
  return (<main><h1>Legacy page</h1>
    <Head><title>{rankmadar.title}</title>
      <meta name="description" content={rankmadar.description || ''} />
      {rankmadar.canonical ? <link rel="canonical" href={rankmadar.canonical} /> : null}
    </Head>
    <p>Pages Router page rendered from resolved metadata.</p></main>);
}
