import amazonLogo    from '@/assets/logos/amazon.svg';
import ebayLogo      from '@/assets/logos/ebay.svg';
import nikeLogo      from '@/assets/logos/nike.svg';
import appleLogo     from '@/assets/logos/apple.svg';
import bestbuyLogo   from '@/assets/logos/bestbuy.svg';
import targetLogo    from '@/assets/logos/target.svg';
import costcoLogo    from '@/assets/logos/costco.svg';
import homedepotLogo from '@/assets/logos/homedepot.svg';
import nordstromLogo from '@/assets/logos/nordstrom.svg';
import macysLogo     from '@/assets/logos/macys.svg';
import { useLanguage } from '@/contexts/LanguageContext';

const stores = [
  { name: 'Amazon',     logo: amazonLogo,    whiteBg: false },
  { name: 'eBay',       logo: ebayLogo,      whiteBg: false },
  { name: 'Nike',       logo: nikeLogo,      whiteBg: true  },
  { name: 'Apple',      logo: appleLogo,     whiteBg: true  },
  { name: 'Best Buy',   logo: bestbuyLogo,   whiteBg: false },
  { name: 'Target',     logo: targetLogo,    whiteBg: false },
  { name: 'Costco',     logo: costcoLogo,    whiteBg: false },
  { name: 'Home Depot', logo: homedepotLogo, whiteBg: false },
  { name: 'Nordstrom',  logo: nordstromLogo, whiteBg: true  },
  { name: "Macy's",     logo: macysLogo,     whiteBg: true  },
  { name: 'Alibaba',    logo: null,          whiteBg: false },
  { name: 'AliExpress', logo: null,          whiteBg: false },
];

export function StoreMarquee() {
  const { lang } = useLanguage();
  const allStores = [...stores, ...stores];

  return (
    <section className="py-12 bg-background border-y border-border/50 overflow-hidden">
      <div className="container mb-8 text-center">
        <h2 className="text-2xl sm:text-3xl font-semibold">
          {lang === 'ar'
            ? 'نتسوق من أمريكا والصين وأوروبا'
            : 'American, Chinese & European Stores'}
        </h2>
        <p className="text-muted-foreground mt-2 text-sm">
          {lang === 'ar'
            ? 'ويمكن الشراء من أي موقع آخر ذي تقييم عالٍ'
            : 'And many more high-rated stores worldwide'}
        </p>
      </div>

      <div className="relative">
        <div className="absolute left-0 top-0 bottom-0 w-24 bg-gradient-to-r from-background to-transparent z-10 pointer-events-none" />
        <div className="absolute right-0 top-0 bottom-0 w-24 bg-gradient-to-l from-background to-transparent z-10 pointer-events-none" />

        <div className="flex animate-marquee hover:[animation-play-state:paused]">
          {allStores.map((store, i) => (
            <div key={`${store.name}-${i}`}
              className="flex-shrink-0 flex items-center justify-center mx-3 px-6 py-3
                bg-card border border-border/50 rounded-xl
                hover:border-primary/30 hover:shadow-soft transition-all
                cursor-pointer min-w-[160px] h-20">

              {store.logo ? (
                /* خلفية بيضاء للشعارات الداكنة — تحل مشكلة Dark Mode */
                <div className={`flex items-center justify-center rounded-lg p-2 ${store.whiteBg ? 'bg-white' : ''}`}>
                  <img src={store.logo} alt={store.name}
                    className="h-8 w-auto max-w-[110px] object-contain" />
                </div>
              ) : (
                <span className="font-semibold text-base text-primary">{store.name}</span>
              )}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
