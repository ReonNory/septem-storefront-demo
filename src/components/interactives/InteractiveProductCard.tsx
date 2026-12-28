import { startingPrice } from "@/lib/productPricing";
import type { CollectionEntry } from "astro:content";
import type { SVGProps } from 'react';
import Styles from './styles.module.css';

export interface Props {
    product: CollectionEntry<"products">;
}
const allTags = ["hot", "new", "off"];

export function IconFire(props: SVGProps<SVGSVGElement>) {
    return (<svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" {...props}><path fill="currentColor" d="M12.832 21.801c3.126-.626 7.168-2.875 7.168-8.69c0-5.291-3.873-8.815-6.658-10.434c-.619-.36-1.342.113-1.342.828v1.828c0 1.442-.606 4.074-2.29 5.169c-.86.559-1.79-.278-1.894-1.298l-.086-.838c-.1-.974-1.092-1.565-1.87-.971C4.461 8.46 3 10.33 3 13.11C3 20.221 8.289 22 10.933 22q.232 0 .484-.015C10.111 21.874 8 21.064 8 18.444c0-2.05 1.495-3.435 2.631-4.11c.306-.18.663.055.663.41v.59c0 .45.175 1.155.59 1.637c.47.546 1.159-.026 1.214-.744c.018-.226.246-.37.442-.256c.641.375 1.46 1.175 1.46 2.473c0 2.048-1.129 2.99-2.168 3.357"></path></svg>);
}

export function IconStarShineBold(props: SVGProps<SVGSVGElement>) {
    return (<svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width={24} height={24} viewBox="0 0 24 24" {...props}><path fill="currentColor" d="M10.577 8.704C11.21 7.568 11.527 7 12 7s.79.568 1.423 1.704l.164.294c.18.323.27.484.41.59c.14.107.316.147.665.226l.318.072c1.23.278 1.845.417 1.991.888c.147.47-.273.96-1.111 1.941l-.217.254c-.238.278-.357.418-.41.59c-.055.172-.037.358 0 .73l.032.338c.127 1.308.19 1.962-.193 2.253c-.383.29-.958.026-2.11-.504l-.298-.138c-.327-.15-.49-.226-.664-.226c-.173 0-.337.076-.664.226l-.298.138c-1.152.53-1.727.795-2.11.504c-.383-.29-.32-.945-.193-2.253l.032-.338c.037-.372.055-.558 0-.73c-.053-.172-.172-.312-.41-.59l-.217-.254c-.838-.98-1.258-1.47-1.111-1.941c.146-.47.76-.61 1.99-.888l.319-.072c.35-.08.524-.119.665-.225c.14-.107.23-.268.41-.59z"></path><path fill="currentColor" fillRule="evenodd" d="M12 1.25a.75.75 0 0 1 .75.75v2a.75.75 0 0 1-1.5 0V2a.75.75 0 0 1 .75-.75m6.53 4.22a.75.75 0 0 1 0 1.06l-.343.343a.75.75 0 0 1-1.06-1.06l.343-.343a.75.75 0 0 1 1.06 0m-13.06 0a.75.75 0 0 1 1.06 0l.344.343a.75.75 0 0 1-1.061 1.06L5.47 6.53a.75.75 0 0 1 0-1.06M1.25 12a.75.75 0 0 1 .75-.75h2a.75.75 0 0 1 0 1.5H2a.75.75 0 0 1-.75-.75m18 0a.75.75 0 0 1 .75-.75h2a.75.75 0 0 1 0 1.5h-2a.75.75 0 0 1-.75-.75M6.873 17.127a.75.75 0 0 1 0 1.06l-.343.343a.75.75 0 0 1-1.06-1.06l.343-.343a.75.75 0 0 1 1.06 0m10.253 0a.75.75 0 0 1 1.061 0l.343.343a.75.75 0 0 1-1.06 1.06l-.343-.343a.75.75 0 0 1 0-1.06M12 19.25a.75.75 0 0 1 .75.75v2a.75.75 0 0 1-1.5 0v-2a.75.75 0 0 1 .75-.75" clipRule="evenodd"></path></svg>);
}

export function IconTagPriceBold(props: SVGProps<SVGSVGElement>) {
    return (<svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width={24} height={24} viewBox="0 0 24 24" {...props}><path fill="currentColor" fillRule="evenodd" d="m16.137 4.728l1.83 1.83C20.656 9.248 22 10.592 22 12.262c0 1.671-1.344 3.015-4.033 5.704c-2.69 2.69-4.034 4.034-5.705 4.034c-1.67 0-3.015-1.344-5.704-4.033l-1.83-1.83c-1.545-1.546-2.318-2.318-2.605-3.321c-.288-1.003-.042-2.068.45-4.197l.283-1.228c.413-1.792.62-2.688 1.233-3.302s1.51-.82 3.302-1.233l1.228-.284c2.13-.491 3.194-.737 4.197-.45c1.003.288 1.775 1.061 3.32 2.606m-4.99 9.6c-.673-.672-.668-1.638-.265-2.403a.75.75 0 0 1 1.04-1.046c.34-.18.713-.276 1.085-.272a.75.75 0 0 1-.014 1.5a.88.88 0 0 0-.609.277c-.387.387-.286.775-.177.884c.11.109.497.21.884-.177c.784-.784 2.138-1.044 3.005-.177c.673.673.668 1.639.265 2.404a.75.75 0 0 1-1.04 1.045a2.2 2.2 0 0 1-1.472.232a.75.75 0 1 1 .302-1.47c.177.037.463-.021.708-.266c.387-.388.286-.775.177-.884c-.11-.109-.497-.21-.884.177c-.784.784-2.138 1.044-3.005.176m-1.126-4.035a2 2 0 1 0-2.829-2.828a2 2 0 0 0 2.829 2.828" clipRule="evenodd"></path></svg>);
}

export function IconAltArrowRightBold(props: SVGProps<SVGSVGElement>) {
    return (<svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width={24} height={24} viewBox="0 0 24 24" {...props}><path fill="currentColor" d="M15.835 11.63L9.205 5.2C8.79 4.799 8 5.042 8 5.57v12.86c0 .528.79.771 1.205.37l6.63-6.43a.5.5 0 0 0 0-.74"></path></svg>);
}

export default function InteractiveProductCard({ product }: Props) {
    const fromPrice = startingPrice(product.data);

    const tag = allTags.filter((v) =>
        product.data.tag.toLowerCase().includes(v),
    )?.[0];
    return (
        <div
            className={`relative h-[225px] w-full overflow-hidden rounded bg-[#0f1422] md:h-[380px] ${Styles.card} block`}
        >
            <img
                src={product.data.image}
                alt={product.data.name}
                loading="lazy"
                decoding="async"
                className={`pointer-events-none absolute inset-0 h-full w-full object-cover object-top transition-transform duration-500 ease-out ${Styles.cardImg}`}
            />
            <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-gradient-to-b from-transparent via-black/70 to-black"
            />
            <a className="relative z-[1] flex h-full w-full flex-col justify-end"
                href={product.data.externalUrl ?? `/products/${product.data.id}`}
                target={product.data.externalUrl ? "_blank" : undefined}
                rel={product.data.externalUrl ? "noopener noreferrer" : undefined}
                aria-label={product.data.externalUrl ? product.data.name + " — Open demo guide (opens in a new tab)" : undefined}
            >
                {
                    tag === "hot" && (
                        <div className="flex items-center absolute top-[20px] left-[16px] rounded font-semibold bg-[#FF9548] text-[10pt] px-2 py-1">
                            <IconFire height={16} width={16} />
                            <span className="px-1">{product.data.tag}</span>
                        </div>
                    )
                }
                {
                    tag === "new" && (
                        <div className="flex items-center absolute top-[20px] left-[20px] rounded font-semibold bg-[#FFD748] text-[10pt] px-2 py-1">
                            <IconStarShineBold />
                            <span className="px-1">{product.data.tag}</span>
                        </div>
                    )
                }
                {
                    tag === "off" && (
                        <div className="flex items-center absolute top-[20px] left-[20px] rounded font-semibold bg-[#96D473] text-[10pt] px-2 py-1">
                            <IconTagPriceBold />
                            <span className="px-1">{product.data.tag}</span>
                        </div>
                    )
                }
                <div className="px-[16px] pt-[30px] pb-[20px] text-white">
                    <h3 className="text-[18pt] font-bold tracking-wider">{product.data.name}</h3>
                    {
                        product.data.highlights.map((highlight) => (
                            <div key={highlight} className="hidden text-[10pt] md:flex flex-row items-center mt-[5px]">
                                <IconAltArrowRightBold className="text-indigo-400" />
                                <span className="font-medium text-slate-300 pl-[4px]">{highlight}</span>
                            </div>
                        ))
                    }
                    <span className="flex flex-row items-baseline mt-[10px]">
                        {fromPrice === null ? (
                          <span className="text-[12pt] font-semibold text-[#F0C75E]">{product.data.guide ? "Compare tiers" : product.data.externalUrl ? "Demo guide ↗" : "Request a quote"}</span>
                        ) : (
                          <>
                            <span className="text-[12pt] text-slate-300 font-medium">From</span>
                            <span className="text-[16pt] font-light pl-[10px] tracking-wider">${fromPrice.toFixed(2)}</span>
                          </>
                        )}
                    </span>
                </div>
            </a>
        </div>
    );
}