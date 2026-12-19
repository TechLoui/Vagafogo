import productsIcon from '../../assets/fiscal/icone-produtos.webp';
import brunchIcon from '../../assets/fiscal/icone-brunch.webp';
import trailIcon from '../../assets/fiscal/icone-trilha.webp';
import productsPhoto from '../../assets/gallery-curated/queijos-e-sabores-640.webp';
import brunchPhoto from '../../assets/gallery-curated/mesa-vista-do-alto-640.webp';
import trailPhoto from '../../assets/trilhaecologica/trilhaecologica-1.jpg';

export const fiscalProfiles = [
  { id: 'balcao', title: 'Produtos de balcão', description: 'Bebidas, alimentos e produtos da fazenda', photo: productsPhoto, icon: productsIcon },
  { id: 'brunch', title: 'Brunch', description: 'Refeições servidas no local', photo: brunchPhoto, icon: brunchIcon },
  { id: 'trilha', title: 'Trilha', description: 'Ingressos e visitação', photo: trailPhoto, icon: trailIcon },
] as const;

export type FiscalProfile = (typeof fiscalProfiles)[number]['id'];
