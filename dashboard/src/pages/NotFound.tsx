import { Link } from 'react-router';
import { useTitle } from '../Layout.tsx';

export function NotFound() {
  useTitle('Page not found');
  return (
    <section className="panel narrow">
      <h1>Page not found</h1>
      <p>
        <Link to="/">Back to the home page</Link>
      </p>
    </section>
  );
}
