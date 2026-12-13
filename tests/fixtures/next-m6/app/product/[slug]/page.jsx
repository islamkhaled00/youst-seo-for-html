import { appMetadata, jsonLdText } from '@youst/adapters';
import { metadataSource } from '../../../youst.mjs';

export async function generateMetadata(props) {
  const source = await metadataSource();
  return appMetadata({ source, pathFor: (params) => '/product/' + params.slug + '/' })(props);
}

export default async function Product({ params }) {
  const source = await metadataSource();
  const resolved = await source.resolve({ url: '/product/' + params.slug + '/' });
  const schema = resolved && resolved.schema;
  return (<main><h1>Product</h1><p>Server-rendered product page for {params.slug}.</p>
    {schema ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdText(schema) }} /> : null}
  </main>);
}
