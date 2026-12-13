import { appMetadata } from '@youst/adapters';
import { metadataSource } from '../../../youst.mjs';

export async function generateMetadata(props) {
  const source = await metadataSource();
  return appMetadata({ source, pathFor: (params) => '/product/' + params.slug + '/' })(props);
}

export default function Product({ params }) {
  return (<main><h1>Product</h1><p>Server-rendered product page for {params.slug}.</p></main>);
}
