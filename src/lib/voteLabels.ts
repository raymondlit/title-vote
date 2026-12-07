export type VoteLabels = {
  recommend: string;
  not_recommend: string;
  abstain: string;
};

export const DEFAULT_VOTE_LABELS: VoteLabels = {
  recommend: "推荐",
  not_recommend: "不推荐",
  abstain: "弃权",
};

type SchoolLike = {
  vote_label_recommend?: string | null;
  vote_label_not_recommend?: string | null;
  vote_label_abstain?: string | null;
  enable_abstain?: boolean | null;
} | null | undefined;

/** 读取学校自定义的投票选项名称，未配置时回落到默认值。 */
export function voteLabels(school: SchoolLike): VoteLabels {
  return {
    recommend: school?.vote_label_recommend?.trim() || DEFAULT_VOTE_LABELS.recommend,
    not_recommend:
      school?.vote_label_not_recommend?.trim() || DEFAULT_VOTE_LABELS.not_recommend,
    abstain: school?.vote_label_abstain?.trim() || DEFAULT_VOTE_LABELS.abstain,
  };
}

/** 学校开启第三个选项或规则允许弃权时，评委端显示「弃权」。 */
export function abstainEnabled(school: SchoolLike, rule?: { allow_abstain: boolean } | null): boolean {
  return !!school?.enable_abstain || !!rule?.allow_abstain;
}
